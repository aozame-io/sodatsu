/** いくつものリポジトリの行を、まとめたり分けたりする。画面の中でも動くので、GitHub を読むものは import しない。 */
import type { Rows, RunRow } from './rows.ts';

/** いくつものリポジトリの行を 1 つにする。数字は、元の PR と CI を合わせて数え直せる */
export function mergeRows(all: readonly Rows[]): Rows {
  const [one] = all;
  if (one === undefined) throw new Error('合わせる行が無い');
  const branches = new Set(all.map(({ branch }) => branch));
  // PR の番号はリポジトリの間で重なるので、振り直す
  let used = 0;
  const parts = all.map((rows) => {
    const start = used;
    used += rows.pulls.reduce((most, { id }) => Math.max(most, id), 0);
    const runs = (list: readonly RunRow[]): RunRow[] =>
      list.map((run) => (run.pull === null ? run : { ...run, pull: run.pull + start }));
    return {
      ...rows,
      pulls: rows.pulls.map((pr) => ({ ...pr, id: pr.id + start })),
      pullRuns: runs(rows.pullRuns),
      mainRuns: runs(rows.mainRuns),
    };
  });
  return {
    repo: null,
    branch: branches.size === 1 ? one.branch : '既定ブランチ',
    now: one.now,
    tz: one.tz,
    first: Math.min(...all.map(({ first }) => first)),
    pulls: parts.flatMap(({ pulls }) => pulls),
    pullRuns: parts.flatMap(({ pullRuns }) => pullRuns),
    mainRuns: parts.flatMap(({ mainRuns }) => mainRuns),
    red: all.flatMap(({ red }) => red),
    releases: all.flatMap(({ releases }) => releases),
    direct: all.flatMap(({ direct }) => direct),
  };
}

/** まとめの行から、1 つのリポジトリの分だけを取り出す。CI の回は、PR に結べたものだけになる */
export function rowsIn(rows: Rows, repo: string): Rows {
  const mine = <T extends { repo: string }>(list: readonly T[]): T[] =>
    list.filter((one) => one.repo === repo);
  const pulls = mine(rows.pulls);
  const ids = new Set(pulls.map(({ id }) => id));
  const runs = (list: readonly RunRow[]): RunRow[] =>
    list.filter(({ pull }) => pull !== null && ids.has(pull));
  const direct = mine(rows.direct);
  return {
    ...rows,
    repo,
    first: Math.min(
      rows.now,
      ...pulls.map(({ created }) => created),
      ...direct.map(({ at }) => at),
    ),
    pulls,
    pullRuns: runs(rows.pullRuns),
    mainRuns: runs(rows.mainRuns),
    red: mine(rows.red),
    releases: mine(rows.releases),
    direct,
  };
}
