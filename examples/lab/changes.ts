/** コミットの数と、変えた行。入れてすぐ書き直された行は、手元のクローンの履歴を順に当てて数える。 */
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

import { definePlugin, type Panel, percent, type Period, type Point, sum } from '../../src/index.ts';
import { type Category, categoryNames, categoryOf, isCounted } from '../../src/rules.ts';
import { DAY, HOUR, type Merged, mergedOf, mid } from './shared.ts';

export type Fate = { category: string; added: number; rewritten: number };

/**
 * `git log -p -U0` を古い順に読み、行ごとに、いつ入ったかを持って進む。
 * 入ってから window の間に消えたか書き換わった行を、分類ごとに数える。まだ window が過ぎていない行は、分母にも入れない。
 */
export async function fates(
  log: AsyncIterable<string>,
  categories: readonly Category[],
  window: number,
  now: number,
): Promise<Fate[]> {
  const out = new Map<string, Fate>();
  /** ファイルごとの、行が入った時刻 */
  const files = new Map<string, number[]>();
  let [at, from, to] = [0, '', ''];
  /** 今のハンクの、まだ読んでいない中身の行 */
  let body = 0;
  /** このファイルで、ここまでにずれた行数 */
  let shift = 0;
  const path = (raw: string): string => (raw === '/dev/null' ? '' : raw.slice(2).replace(/\t$/, ''));
  const fate = (name: string): Fate | null => {
    const category = categoryOf(name, categories);
    if (!isCounted(category, categories)) return null;
    const row = out.get(category) ?? { category, added: 0, rewritten: 0 };
    out.set(category, row);
    return row;
  };
  for await (const line of log) {
    if (body > 0) {
      // 「\ No newline at end of file」は、中身の行ではない
      if (!line.startsWith('\\')) body -= 1;
      continue;
    }
    if (line.startsWith('commit ')) at = Number(line.slice(7)) * 1000;
    else if (line.startsWith('diff --git ')) [from, to, shift] = ['', '', 0];
    else if (line.startsWith('rename from ')) from = line.slice(12);
    else if (line.startsWith('rename to ')) {
      files.set(line.slice(10), files.get(from) ?? []);
      files.delete(from);
    } else if (line.startsWith('--- ')) from = path(line.slice(4));
    else if (line.startsWith('+++ ')) to = path(line.slice(4));
    const hunk = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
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
    for (const birth of tail.splice(0, gone))
      if (birth + window <= now && at - birth < window) row.rewritten += 1;
    for (let i = 0; i < born; i += 1) lines.push(at);
    for (const birth of tail) lines.push(birth);
    shift += born - gone;
    if (at + window <= now) row.added += born;
  }
  return [...out.values()];
}

async function readFates(clone: string, categories: readonly Category[], window: number, now: number): Promise<Fate[]> {
  const args = ['-C', clone, '-c', 'core.quotePath=false', '-c', 'diff.noprefix=false', '-c', 'diff.mnemonicPrefix=false'];
  // 既定ブランチから見た 1 回の変更ずつ。PR の途中の書き直しは入らない
  args.push('log', '--first-parent', '-m', '--reverse', '-M', '-U0', '-p', '--no-color', '--no-ext-diff', '--format=commit %ct', 'HEAD');
  const git = spawn('git', args, { stdio: ['ignore', 'pipe', 'inherit'] });
  const done = new Promise<number | null>((resolve, reject) => git.on('close', resolve).on('error', reject));
  const found = await fates(createInterface({ input: git.stdout, crlfDelay: Infinity }), categories, window, now);
  if ((await done) !== 0) throw new Error('git log が失敗した');
  return found;
}

/** 区切りごとの合計。何も無い区切りも 0 で並べる */
export function totals(values: readonly (readonly [at: number, value: number])[], { bucket, tz }: Period): Point[] {
  if (values.length === 0) return [];
  const unit = bucket === 'hour' ? HOUR : bucket === 'day' ? DAY : 7 * DAY;
  // 1970-01-01 は木曜。週は月曜から
  const base = bucket === 'week' ? 4 * DAY : 0;
  const slot = (at: number): number => Math.floor((at + tz * HOUR - base) / unit);
  const slots = new Map<number, number>();
  for (const [at, value] of values) slots.set(slot(at), (slots.get(slot(at)) ?? 0) + value);
  const keys = [...slots.keys()];
  const first = keys.reduce((a, b) => Math.min(a, b));
  const last = keys.reduce((a, b) => Math.max(a, b));
  return Array.from({ length: last - first + 1 }, (_, i) => {
    const iso = new Date((first + i) * unit + base).toISOString();
    const day = iso.slice(5, 10).replace('-', '/');
    return { label: bucket === 'hour' ? `${day} ${iso.slice(11, 13)}時` : day, value: slots.get(first + i) ?? 0 };
  });
}

type Row = { merged: number; commits: number; after: number; add: Record<string, number>; del: Record<string, number> };
type Data = { rows: Row[]; commits: number[]; names: string[]; fates: Fate[] | null; window: number };

export const codeChanges = definePlugin<Data>({
  name: 'lab-changes',
  title: 'コミットと変更した行（試作）',
  lead: '多いほど良いという数字ではない。生成物などの、数えない種類は除く。',
  async collect({ repo, period }) {
    const { categories } = repo;
    const pulls = await repo.pulls();
    // 積んだ PR には同じコミットが入っているので、sha で 1 つにする
    const own = new Map(
      pulls.flatMap((pr) => pr.commits.filter(({ merge }) => !merge).map(({ sha, at }) => [sha, at] as const)),
    );
    const linesBy = (pr: Merged, of: 'additions' | 'deletions'): Record<string, number> => {
      const found: Record<string, number> = {};
      for (const file of pr.files) {
        const category = categoryOf(file.name, categories);
        if (isCounted(category, categories)) found[category] = (found[category] ?? 0) + file[of];
      }
      return found;
    };
    const window = period.bucket === 'hour' ? DAY : 14 * DAY;
    const { clone } = repo.options;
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
      fates: clone === undefined ? null : await readFates(clone, categories, window, period.now),
      window,
    };
  },
  panels({ rows, commits, names, fates: found, window }, { period }) {
    if (rows.length === 0) return [];
    const total = (of: 'add' | 'del', name: string): number => sum(rows.map((row) => row[of][name] ?? 0));
    const all = (row: Row, of: 'add' | 'del'): number => sum(Object.values(row[of]));
    const span = window === DAY ? '24 時間' : '14 日';
    const after = (from: number, to: number): number => rows.filter((row) => row.after >= from && row.after <= to).length;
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
      const [added, rewritten] = [sum(found.map((f) => f.added)), sum(found.map((f) => f.rewritten))];
      panels.push({
        type: 'stat',
        label: `${span}以内に書き直された行`,
        value: percent(rewritten, added),
        unit: '%',
        hint: `入った ${added.toLocaleString('ja-JP')} 行のうち。消した行と、書き換えた行。ファイルの中で動かした行も入る`,
      });
    }
    panels.push(
      {
        type: 'table',
        title: '種類ごとの行（入った PR の合計）',
        head: ['種類', '足した行', '消した行', ...(found === null ? [] : [`${span}以内に書き直された（%）`])],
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
        rows: [['0', after(0, 0)], ['1', after(1, 1)], ['2', after(2, 2)], ['3 以上', after(3, Infinity)]],
      },
      { type: 'bars', title: `${period.bucketLabel}ごとの、足した行`, unit: '行', points: totals(rows.map((r) => [r.merged, all(r, 'add')]), period) },
      { type: 'bars', title: `${period.bucketLabel}ごとの、消した行`, unit: '行', points: totals(rows.map((r) => [r.merged, all(r, 'del')]), period) },
      { type: 'bars', title: `${period.bucketLabel}ごとのコミット`, unit: '個', points: totals(commits.map((at) => [at, 1]), period) },
    );
    return panels;
  },
});
