/** 既定ブランチの履歴を辿り、変えた行がいつ入った行かを数える。 */
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

import { type Category, categoryOf, isCounted } from '../rules.ts';
import { command } from '../run.ts';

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
export async function isShallow(clone: string): Promise<boolean> {
  const { stdout } = await command('git', ['-C', clone, 'rev-parse', '--is-shallow-repository']);
  return stdout.trim() === 'true';
}

export async function readHistory(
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
