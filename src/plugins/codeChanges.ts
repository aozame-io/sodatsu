import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

/** コミットの数と、変えた行。入れてすぐ書き直された行は、手元のクローンの履歴を順に当てて数える。 */
import { CodeIcon } from '@soroe/icons/preact';

import { percent, sum } from '../math.ts';
import { inside, type Period, type Point } from '../period.ts';
import { definePlugin, type Panel } from '../plugin.ts';
import { type Category, categoryNames, categoryOf, isCounted } from '../rules.ts';
import { command } from '../run.ts';
import { BUCKET_MS, DAY, floor, short } from '../time.ts';
import { type Merged, mergedOf, mid, perRepo } from './shared.ts';

export type Fate = { category: string; added: number; rewritten: number };
/** 1 回の変更で変えた行。fresh は純粋に増えた行、young は入ってすぐの行、old は前からあった行を、消したか書き換えたもの */
export type Work = { at: number; fresh: number; young: number; old: number };

const pathIn = (raw: string): string =>
  raw === '/dev/null' ? '' : raw.slice(2).replace(/\t$/u, '');

/**
 * `git log -p -U0` を古い順に読み、行ごとに、いつ入ったかを持って進む。
 * fates は、入ってから window の間に消えたか書き換わった行を、分類ごとに数えたもの。まだ window が過ぎていない行は、分母にも入れない。
 * works は、変えた行を、相手の行の古さで分けたもの。
 */
export async function walk(
  log: AsyncIterable<string>,
  categories: readonly Category[],
  window: number,
  now: number,
): Promise<{ fates: Fate[]; works: Work[] }> {
  const works: Work[] = [];
  const out = new Map<string, Fate>();
  /** ファイルごとの、行が入った時刻 */
  const files = new Map<string, number[]>();
  let [at, from, to] = [0, '', ''];
  /** 今のハンクの、まだ読んでいない中身の行 */
  let body = 0;
  /** このファイルで、ここまでにずれた行数 */
  let shift = 0;
  const fate = (name: string): Fate | null => {
    const category = categoryOf(name, categories);
    if (!isCounted(category, categories)) return null;
    const row = out.get(category) ?? { category, added: 0, rewritten: 0 };
    out.set(category, row);
    return row;
  };
  // oxlint-disable-next-line no-restricted-syntax -- 長い履歴を貯めずに、1 行ずつ読む
  for await (const line of log) {
    if (body > 0) {
      // 「\ No newline at end of file」は、中身の行ではない
      if (!line.startsWith('\\')) body -= 1;
      continue;
    }
    if (line.startsWith('commit ')) {
      at = Number(line.slice(7)) * 1000;
      works.push({ at, fresh: 0, young: 0, old: 0 });
    } else if (line.startsWith('diff --git ')) [from, to, shift] = ['', '', 0];
    else if (line.startsWith('rename from ')) from = line.slice(12);
    else if (line.startsWith('rename to ')) {
      files.set(line.slice(10), files.get(from) ?? []);
      files.delete(from);
    } else if (line.startsWith('--- ')) from = pathIn(line.slice(4));
    else if (line.startsWith('+++ ')) to = pathIn(line.slice(4));
    const hunk = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/u.exec(line);
    if (hunk === null) continue;
    const [start, gone, born] = [Number(hunk[1]), Number(hunk[2] ?? 1), Number(hunk[4] ?? 1)];
    body = gone + born;
    const name = to === '' ? from : to;
    const row = fate(name);
    if (row === null) continue;
    const lines = files.get(name) ?? [];
    files.set(name, lines);
    // 消す行が無いハンクの番号は「その行の後ろ」を指す
    const index = (gone === 0 ? start : start - 1) + shift;
    const tail = lines.splice(index);
    const work = works.at(-1);
    // oxlint-disable-next-line no-restricted-syntax -- 履歴の全部の行を通るので、行ごとに関数を呼ばない
    for (const birth of tail.splice(0, gone)) {
      const young = at - birth < window;
      if (work !== undefined) work[young ? 'young' : 'old'] += 1;
      if (young && birth + window <= now) row.rewritten += 1;
    }
    // 消した行の代わりに入った行は、書き直しのほうで数えてある
    if (work !== undefined) work.fresh += Math.max(0, born - gone);
    // oxlint-disable-next-line no-restricted-syntax -- 何万行もあると、push(...) では引数の上限に当たる
    for (let i = 0; i < born; i += 1) lines.push(at);
    // oxlint-disable-next-line no-restricted-syntax -- 上と同じ
    for (const birth of tail) lines.push(birth);
    shift += born - gone;
    if (at + window <= now) row.added += born;
  }
  return { fates: [...out.values()], works };
}

/** 履歴が途中までしか無いクローン。古い行が、いま入ったように見えてしまう */
async function isShallow(clone: string): Promise<boolean> {
  const { stdout } = await command('git', ['-C', clone, 'rev-parse', '--is-shallow-repository']);
  return stdout.trim() === 'true';
}

async function readHistory(
  clone: string,
  categories: readonly Category[],
  window: number,
  now: number,
) {
  const args = [
    '-C',
    clone,
    '-c',
    'core.quotePath=false',
    '-c',
    'diff.noprefix=false',
    '-c',
    'diff.mnemonicPrefix=false',
    // 既定ブランチから見た 1 回の変更ずつ。PR の途中の書き直しは入らない
    'log',
    '--first-parent',
    '-m',
    '--reverse',
    '-M',
    '-U0',
    '-p',
    '--no-color',
    '--no-ext-diff',
    '--format=commit %ct',
    'HEAD',
  ];
  const git = spawn('git', args, { stdio: ['ignore', 'pipe', 'inherit'] });
  const done = new Promise<number | null>((resolve, reject) => {
    git.on('close', resolve).on('error', reject);
  });
  const found = await walk(
    createInterface({ input: git.stdout, crlfDelay: Infinity }),
    categories,
    window,
    now,
  );
  if ((await done) !== 0) throw new Error('git log が失敗した');
  return found;
}

/** 区切りごとの合計。何も無い区切りも 0 で並べる */
export function totals(
  values: readonly (readonly [at: number, value: number])[],
  { bucket, tz }: Pick<Period, 'bucket' | 'tz'>,
): Point[] {
  const slots = new Map<number, number>();
  values.forEach(([at, value]) => {
    const start = floor(at, bucket, tz);
    slots.set(start, (slots.get(start) ?? 0) + value);
  });
  const starts = [...slots.keys()].toSorted((a, b) => a - b);
  const [first, last] = [starts[0], starts.at(-1)];
  if (first === undefined || last === undefined) return [];
  return Array.from({ length: Math.round((last - first) / BUCKET_MS[bucket]) + 1 }, (_, i) => {
    const at = first + i * BUCKET_MS[bucket];
    return { label: short(at, bucket, tz), value: slots.get(at) ?? 0 };
  });
}

type Row = {
  merged: number;
  commits: number;
  after: number;
  add: Record<string, number>;
  del: Record<string, number>;
};
type Data = {
  rows: Row[];
  commits: number[];
  names: string[];
  fates: Fate[] | null;
  works: Work[];
  shallow: boolean;
  window: number;
};

function breakdown(works: readonly Work[], span: string, { last, prev, label }: Period): Panel {
  const share = (list: readonly Work[], of: (work: Work) => number): number | null =>
    percent(sum(list.map(of)), sum(list.map(({ fresh, young, old }) => fresh + young + old)));
  const kinds: readonly (readonly [name: string, of: (work: Work) => number])[] = [
    ['新しく増えた行', ({ fresh }) => fresh],
    [`入って ${span}以内の行の書き直し`, ({ young }) => young],
    ['それより古い行の書き直し', ({ old }) => old],
  ];
  const during = (time: Period['last']): Work[] => works.filter(({ at }) => inside(at, time));
  return {
    type: 'table',
    title: '変えた行の内訳（既定ブランチ）',
    head: ['何を変えたか', `直近${label}（%）`, 'その前（%）', '全履歴（%）', '全履歴の行'],
    rows: kinds.map(([name, of]) => [
      name,
      share(during(last), of),
      share(during(prev), of),
      share(works, of),
      sum(works.map(of)),
    ]),
  };
}

const linesOf = (row: Row, of: 'add' | 'del'): number => sum(Object.values(row[of]));
const rowsIn = (data: readonly Data[]): Row[] => data.flatMap((d) => d.rows);
const totalOf = (list: readonly Row[], of: 'add' | 'del'): number =>
  sum(list.flatMap((row) => Object.values(row[of])));

export const codeChanges = definePlugin<Data>({
  name: 'code-changes',
  title: 'コミットと変更した行',
  icon: CodeIcon,
  group: '量と大きさ',
  lead: '多いほど良いという数字ではない。生成物などの、数えない種類は除く。',
  async collect({ repo, period }) {
    const { categories } = repo;
    const pulls = await repo.pulls();
    // 積んだ PR には同じコミットが入っているので、sha で 1 つにする
    const own = new Map(
      pulls.flatMap((pr) =>
        pr.commits.filter(({ merge }) => !merge).map(({ sha, at }) => [sha, at] as const),
      ),
    );
    const linesBy = (pr: Merged, of: 'additions' | 'deletions'): Record<string, number> => {
      const found: Record<string, number> = {};
      pr.files.forEach((file) => {
        const category = categoryOf(file.name, categories);
        if (isCounted(category, categories)) found[category] = (found[category] ?? 0) + file[of];
      });
      return found;
    };
    const window = period.bucket === 'hour' ? DAY : 14 * DAY;
    const { clone } = repo.options;
    const shallow = clone !== undefined && (await isShallow(clone));
    const history =
      clone === undefined || shallow
        ? null
        : await readHistory(clone, categories, window, period.now);
    return {
      rows: mergedOf(pulls).map((pr) => {
        const mine = pr.commits.filter(({ merge }) => !merge);
        return {
          merged: pr.merged,
          commits: mine.length,
          after: mine.filter(({ at }) => at !== null && at > pr.created).length,
          add: linesBy(pr, 'additions'),
          del: linesBy(pr, 'deletions'),
        };
      }),
      commits: [...own.values()].filter((at) => at !== null),
      names: categoryNames(categories).filter((name) => isCounted(name, categories)),
      fates: history?.fates ?? null,
      works: history?.works ?? [],
      shallow,
      window,
    };
  },
  panels({ rows, commits, names, fates: found, works, shallow, window }, { period }) {
    if (rows.length === 0) return [];
    const total = (of: 'add' | 'del', name: string): number =>
      sum(rows.map((row) => row[of][name] ?? 0));
    const span = window === DAY ? '24 時間' : '14 日';
    const after = (from: number, to: number): number =>
      rows.filter((row) => row.after >= from && row.after <= to).length;
    const panels: Panel[] = [
      {
        type: 'stat',
        label: 'PR 1 本のコミット',
        value: mid(rows.map((row) => row.commits)),
        unit: '個',
        hint: '中央値。取りこみのマージは除く',
      },
      {
        type: 'stat',
        label: '開いた後にコミットを足した PR',
        value: percent(rows.filter((row) => row.after > 0).length, rows.length),
        unit: '%',
        hint: 'やり直しの目安。早めに PR を開いて続きを足す進め方でも増える',
      },
    ];
    if (found !== null) {
      const [added, rewritten] = [
        sum(found.map((f) => f.added)),
        sum(found.map((f) => f.rewritten)),
      ];
      panels.push({
        type: 'stat',
        label: `${span}以内に書き直された行`,
        value: percent(rewritten, added),
        unit: '%',
        hint: `入った ${added.toLocaleString('ja-JP')} 行のうち。消した行と、書き換えた行。ファイルの中で動かした行も入る`,
      });
    }
    if (works.some(({ fresh, young, old }) => fresh + young + old > 0))
      panels.push(breakdown(works, span, period));
    panels.push(
      {
        type: 'table',
        title: '種類ごとの行（入った PR の合計）',
        head: [
          '種類',
          '足した行',
          '消した行',
          ...(found === null ? [] : [`${span}以内に書き直された（%）`]),
        ],
        rows: names.map((name) => {
          const fate = found?.find(({ category }) => category === name);
          const share = fate === undefined ? null : percent(fate.rewritten, fate.added);
          return [name, total('add', name), total('del', name), ...(found === null ? [] : [share])];
        }),
      },
      {
        type: 'table',
        title: '開いた後に足したコミット',
        head: ['足した数', 'PR'],
        rows: [
          ['0', after(0, 0)],
          ['1', after(1, 1)],
          ['2', after(2, 2)],
          ['3 以上', after(3, Infinity)],
        ],
      },
      {
        type: 'bars',
        title: `${period.bucketLabel}ごとの、足した行`,
        unit: '行',
        points: totals(
          rows.map((r) => [r.merged, linesOf(r, 'add')]),
          period,
        ),
      },
      {
        type: 'bars',
        title: `${period.bucketLabel}ごとの、消した行`,
        unit: '行',
        points: totals(
          rows.map((r) => [r.merged, linesOf(r, 'del')]),
          period,
        ),
      },
      {
        type: 'bars',
        title: `${period.bucketLabel}ごとのコミット`,
        unit: '個',
        points: totals(
          commits.map((at) => [at, 1]),
          period,
        ),
      },
    );
    if (shallow)
      panels.push({
        type: 'text',
        text: `手元のクローンに履歴が全部は無いので、${span}以内に書き直された行は数えていない。GitHub Actions なら、checkout に fetch-depth: 0 を付ける。`,
      });
    return panels;
  },
  overview: (all) => {
    if (rowsIn(all.map(({ data }) => data)).length === 0) return [];
    return [
      perRepo(
        '全期間',
        ['コミット', '足した行', '消した行', 'PR 1 本のコミット（中央値）'],
        all,
        (data) => [
          data.reduce((n, d) => n + d.commits.length, 0),
          totalOf(rowsIn(data), 'add'),
          totalOf(rowsIn(data), 'del'),
          [mid(rowsIn(data).map((row) => row.commits)), rowsIn(data).length],
        ],
      ),
    ];
  },
});
