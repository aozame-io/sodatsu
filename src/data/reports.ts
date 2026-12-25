/** CI が出すテスト結果とカバレッジのファイルを読む。どの形かは、名前ではなく中身で決める。 */
import { type Json, num, rec } from '../json.ts';
import type { CoverageData, Ratio, TestData } from './types.ts';

/** 中身を見る前に、拡張子で絞る */
export const readable = (name: string): boolean => /\.(?:xml|info|lcov|json)$/iu.test(name);

const ENTITIES: Readonly<Record<string, string>> = {
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  amp: '&',
};
const decode = (text: string): string =>
  text.replaceAll(
    /&(?:#x([\da-f]+)|#(\d+)|(\w+));/giu,
    (whole, hex?: string, decimal?: string, name?: string) => {
      const code = hex === undefined ? Number(decimal) : Number.parseInt(hex, 16);
      if (name === undefined) return code <= 0x10_ff_ff ? String.fromCodePoint(code) : whole;
      return ENTITIES[name] ?? whole;
    },
  );

type Tag = { name: string; close: boolean; empty: boolean; attributes: Record<string, string> };
/** XML のタグを順に返す。中の文は読まない */
function* tags(xml: string): Generator<Tag> {
  // 注釈と CDATA の中にある、タグに見える文を飛ばす
  const pattern =
    /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<(\/?)([A-Za-z_][\w:.-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/gu;
  // oxlint-disable-next-line no-restricted-syntax -- 大きな XML でも、タグを貯めずに 1 つずつ返す
  for (const [, slash, name, rest = ''] of xml.matchAll(pattern)) {
    if (name === undefined) continue;
    const attributes: Record<string, string> = Object.fromEntries(
      [...rest.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/gu)].map(
        ([, key = '', double, single]) => [key, decode(double ?? single ?? '')],
      ),
    );
    yield { name, close: slash === '/', empty: rest.trimEnd().endsWith('/'), attributes };
  }
}

/** クラスの所に describe だけを書く道具もあるので、ファイルがあれば添える。絶対の道は、走らせた機械で変わるので使わない */
function suiteOf({ classname = '', file = '' }: Record<string, string>): string {
  const path = /^(?:\/|[A-Za-z]:)/u.test(file) || classname.includes(file) ? '' : file;
  return [path, classname].filter(Boolean).join(' › ');
}

/** JUnit の XML。中で決まった結果を書くタグは、道具ごとに少し違う */
export function junit(xml: string): TestData[] {
  const out: TestData[] = [];
  let now: TestData | null = null;
  // oxlint-disable-next-line no-restricted-syntax -- どの試験の中かを持って、タグを順に読む
  for (const { name, close, attributes } of tags(xml)) {
    if (name === 'testcase' && !close) {
      const seconds = Number((attributes['time'] ?? '').replaceAll(',', '') || Number.NaN);
      now = {
        suite: suiteOf(attributes),
        name: attributes['name'] ?? '',
        status: 'passed',
        seconds: Number.isFinite(seconds) ? seconds : null,
      };
      out.push(now);
    } else if (close || now === null) continue;
    else if (name === 'failure' || name === 'error') now.status = 'failed';
    else if (name === 'skipped') now.status = 'skipped';
    // やり直して通ったもの（Maven の Surefire など）
    else if ((name === 'flakyFailure' || name === 'flakyError') && now.status === 'passed')
      now.status = 'flaky';
  }
  return out;
}

/** ファイルごとの、行の番号と、通った回数 */
type Lines = Map<string, Map<number, number>>;
type Branches = Map<string, Ratio>;
const ratio = (covered: number, total: number): Ratio | null =>
  total === 0 ? null : { covered, total };
function totals(lines: Lines, branches: Branches): CoverageData | null {
  const all = [...lines.values()].flatMap((file) => [...file.values()]);
  const counted = ratio(all.filter((hits) => hits > 0).length, all.length);
  if (counted === null) return null;
  const list = [...branches.values()];
  return {
    lines: counted,
    branches: ratio(
      list.reduce((n, { covered }) => n + covered, 0),
      list.reduce((n, { total }) => n + total, 0),
    ),
  };
}

/** 分けて走らせたテストは、同じファイルを何度も書く。行ごとに足し合わせる */
function lcov(texts: readonly string[]): CoverageData | null {
  const lines: Lines = new Map();
  const branches = new Map<string, number>();
  // oxlint-disable-next-line no-restricted-syntax -- ファイルごとに、どのソースの行かを初めから数え直す
  for (const text of texts) {
    let file = '';
    // oxlint-disable-next-line no-restricted-syntax -- どのソースの行かを持って、順に読む
    for (const row of text.split(/\r?\n/u)) {
      if (row.startsWith('SF:')) {
        file = row.slice(3);
        if (!lines.has(file)) lines.set(file, new Map());
      } else if (row.startsWith('DA:')) {
        const [line, hits] = row.slice(3).split(',').map(Number);
        const own = lines.get(file);
        if (own !== undefined && line !== undefined)
          own.set(line, (own.get(line) ?? 0) + (hits ?? 0));
      } else if (row.startsWith('BRDA:')) {
        const [line, block, branch, taken] = row.slice(5).split(',');
        const name = `${file}\n${line},${block},${branch}`;
        branches.set(name, (branches.get(name) ?? 0) + (Number(taken) || 0));
      }
    }
  }
  const taken = [...branches.values()].filter((hits) => hits > 0).length;
  return totals(lines, new Map([['', { covered: taken, total: branches.size }]]));
}

function cobertura(texts: readonly string[]): CoverageData | null {
  const lines: Lines = new Map();
  const branches: Branches = new Map();
  // oxlint-disable-next-line no-restricted-syntax -- ファイルごとに、どのソースの行かを初めから数え直す
  for (const text of texts) {
    let file = '';
    // メソッドの中の行は、クラスの行にもう一度出る
    let inMethods = false;
    // oxlint-disable-next-line no-restricted-syntax -- どのソースの行かを持って、タグを順に読む
    for (const { name, close, empty, attributes } of tags(text)) {
      if (name === 'methods') inMethods = !close && !empty;
      if (name === 'class' && !close) {
        file = attributes['filename'] ?? '';
        if (!lines.has(file)) lines.set(file, new Map());
      }
      if (name !== 'line' || close || inMethods) continue;
      const line = Number(attributes['number']);
      const own = lines.get(file);
      own?.set(line, (own.get(line) ?? 0) + Number(attributes['hits']));
      const found = /\((\d+)\/(\d+)\)/u.exec(attributes['condition-coverage'] ?? '');
      if (found === null) continue;
      const [covered, total] = [Number(found[1]), Number(found[2])];
      const had = branches.get(`${file}\n${line}`);
      // どちらの枝を通ったかは書かれていないので、多いほうを使う
      branches.set(`${file}\n${line}`, { covered: Math.max(covered, had?.covered ?? 0), total });
    }
  }
  return totals(lines, branches);
}

/** Istanbul の coverage-final.json。Jest と Vitest が、設定しなくても書き出す。行は、Istanbul と同じく、文の始まる行で数える */
function istanbul(rows: readonly Json[]): CoverageData | null {
  const lines: Lines = new Map();
  const branches = new Map<string, number>();
  rows.forEach((row) => {
    Object.entries(row).forEach(([file, value]) => {
      const { statementMap, s, b } = rec(value);
      const own = lines.get(file) ?? new Map<number, number>();
      lines.set(file, own);
      const here = new Map<number, number>();
      Object.entries(rec(statementMap)).forEach(([id, place]) => {
        const line = num(rec(rec(place)['start']), 'line');
        here.set(line, Math.max(here.get(line) ?? 0, num(rec(s), id)));
      });
      here.forEach((hits, line) => {
        own.set(line, (own.get(line) ?? 0) + hits);
      });
      Object.entries(rec(b)).forEach(([id, ways]) => {
        (Array.isArray(ways) ? ways : []).forEach((hits, way) => {
          const name = JSON.stringify([file, id, way]);
          branches.set(name, (branches.get(name) ?? 0) + (Number(hits) || 0));
        });
      });
    });
  });
  const taken = [...branches.values()].filter((hits) => hits > 0).length;
  return totals(lines, new Map([['', { covered: taken, total: branches.size }]]));
}

/** Istanbul の coverage-summary.json。合計だけなので、いくつもあれば足す */
function summaries(rows: readonly unknown[]): CoverageData | null {
  const add = (key: string): Ratio | null => {
    const parts = rows.map((row) => rec(rec(rec(row)['total'])[key]));
    return ratio(
      parts.reduce((n, part) => n + num(part, 'covered'), 0),
      parts.reduce((n, part) => n + num(part, 'total'), 0),
    );
  };
  const lines = add('lines');
  return lines === null ? null : { lines, branches: add('branches') };
}

/** 1 回分のファイルから、テストとカバレッジを取り出す。読める形が無ければ、どちらも null */
export function readReports(files: readonly { name: string; text: string }[]): {
  tests: TestData[] | null;
  coverage: CoverageData | null;
} {
  const tests: TestData[] = [];
  let ran = false;
  const found = {
    lcov: [] as string[],
    cobertura: [] as string[],
    final: [] as Json[],
    summary: [] as unknown[],
  };
  // oxlint-disable-next-line no-restricted-syntax -- 中身を見て分け、読めないものは飛ばす
  for (const { name, text } of files) {
    const body = text.replace(/^\uFEFF/u, '');
    if (/^(?:TN|SF):/mu.test(body.slice(0, 2000))) found.lcov.push(body);
    else if (/\.json$/iu.test(name)) {
      let value: unknown = null;
      try {
        value = JSON.parse(body);
      } catch {
        continue;
      }
      if (typeof rec(rec(rec(value)['total'])['lines'])['total'] === 'number')
        found.summary.push(value);
      else if (typeof rec(Object.values(rec(value))[0])['statementMap'] === 'object')
        found.final.push(rec(value));
    } else {
      const [root] = tags(body);
      if (root?.name === 'testsuites' || root?.name === 'testsuite') {
        ran = true;
        tests.push(...junit(body));
      } else if (root?.name === 'coverage' && root.attributes['line-rate'] !== undefined)
        found.cobertura.push(body);
    }
  }
  return {
    tests: ran ? tests : null,
    // 同じ結果を 2 つの形で書くことがある。足すと 2 倍になるので、細かいほうだけを使う
    coverage:
      lcov(found.lcov) ??
      cobertura(found.cobertura) ??
      istanbul(found.final) ??
      summaries(found.summary),
  };
}
