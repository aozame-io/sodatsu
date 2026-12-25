/** 既定ブランチに入った変更を、PR で入ったものと、直接入れたものに分ける。 */
import type { MainCommitData } from '../data/types.ts';
import type { Pull } from './pulls.ts';

/** 既定ブランチに入った変更 1 つ。マージなら 1 回、そうでなければコミット 1 つ */
export type Landing = {
  commit: MainCommitData;
  at: number;
  /** PR の番号。直接入れたものは null */
  pull: number | null;
};
type Known = Pick<Pull, 'number' | 'merged' | 'mergeSha' | 'commits'>;

/** GitHub がマージするときに付ける文。設定で変えられるので、PR を読めていないときだけ使う */
const SAID = /^(?:Merge pull request #(\d+) from |.*\(#(\d+)\)$)/u;
const said = (message: string): number | null => {
  const found = SAID.exec(message.split('\n', 1)[0] ?? '');
  return found === null ? null : Number(found[1] ?? found[2]);
};

/**
 * 古い順に返す。先頭のコミットから 1 つ目の親を辿るので、マージで入った中のコミットは、別には数えない。
 * commits は新しい順で、先頭が既定ブランチの今のコミット
 */
export function landingsOf(commits: readonly MainCommitData[], pulls: readonly Known[]): Landing[] {
  const bySha = new Map(commits.map((commit) => [commit.sha, commit]));
  const line: MainCommitData[] = [];
  let next = commits[0];
  // oxlint-disable-next-line no-restricted-syntax -- 親を 1 つずつ辿る
  while (next !== undefined) {
    line.push(next);
    const [parent] = next.parents;
    next = parent === undefined ? undefined : bySha.get(parent);
  }

  const merged = pulls.filter((pr) => pr.merged !== null);
  const byMerge = new Map(merged.map((pr) => [pr.mergeSha, pr]));
  // 手元でマージして送った PR と、早送りで入った PR
  const having = new Map(
    merged.flatMap((pr) => pr.commits.map(({ sha }) => [sha, pr.number] as const)),
  );
  const found = new Map<string, number>();
  line.forEach((commit, i) => {
    const pr = byMerge.get(commit.sha);
    if (pr === undefined) return;
    found.set(commit.sha, pr.number);
    if (commit.merge) return;
    // rebase で入れると、PR のコミットが別の sha で並び、最後の 1 つだけが PR に結ばれる。前の分は文で確かめる
    const own = pr.commits.filter(({ merge }) => !merge).toReversed();
    if (own[0]?.message !== commit.message) return;
    const end = own.findIndex(({ message }, back) => line[i + back]?.message !== message);
    line.slice(i + 1, i + (end === -1 ? own.length : end)).forEach(({ sha }) => {
      found.set(sha, pr.number);
    });
  });
  return line
    .map((commit) => ({
      commit,
      at: commit.committedAt ?? commit.authoredAt ?? 0,
      pull:
        found.get(commit.sha) ??
        having.get(commit.sha) ??
        commit.parents.slice(1).flatMap((sha) => having.get(sha) ?? [])[0] ??
        said(commit.message),
    }))
    .toReversed();
}
