/** CI の回を PR に結び、PR ごとの結果を出す。 */
import type { Pull } from './pulls.ts';
import type { Run } from './runs.ts';

/** PR の CI と、マージした後の既定ブランチの CI。走っていなければ null */
export type Checks = { fails: number | null; brokeMain: boolean | null };

type Result = Pick<Run, 'sha' | 'conclusion'>;
/** CI の回を結ぶのに見るもの */
export type Linkable = Pick<Pull, 'number' | 'branch' | 'headRepo' | 'created' | 'closed' | 'shas'>;
type PullRun = Pick<Run, 'sha' | 'branch' | 'headRepo' | 'start' | 'conclusion'>;
const decided = (run: Result): boolean =>
  run.conclusion === 'failure' || run.conclusion === 'success';

const wasOpen = (pr: Linkable, run: PullRun): boolean =>
  pr.created <= run.start && run.start <= (pr.closed ?? Infinity);

/**
 * PR に結んだ手がかり。sha は、コミットが今もその PR にある。branch は、コミットは無い（force-push で作り直した）が、
 * 走ったときに同じブランチから開いていた
 */
type LinkedBy = 'sha' | 'branch';
type Link<R> = { run: R; pull: number; by: LinkedBy };

/**
 * CI の回を PR に結ぶ。having は、同じコミットがある PR。同じコミットは、積んだ PR や、ほかの PR を取りこんだ PR、
 * 同じブランチから出し直した PR にも入る。named は、同じ名前のブランチの PR。名前は使い回され、フォークとも重なる。
 * PR の CI は、その PR が開いている間に、その PR のブランチで走る。だから、両方に合うものを上から選ぶ
 */
function linkOf(
  run: PullRun,
  having: readonly Linkable[],
  named: readonly Linkable[],
): { pr: Linkable; by: LinkedBy } | null {
  const own = (pr: Linkable): boolean => pr.branch === run.branch && pr.headRepo === run.headRepo;
  const open = having.filter((pr) => wasOpen(pr, run));
  const exact = open.find(own);
  if (exact !== undefined) return { pr: exact, by: 'sha' };
  // 1 本に決まらなければ、選ばない
  const [branch, ...others] = named.filter((pr) => own(pr) && wasOpen(pr, run));
  if (branch !== undefined && others.length === 0) return { pr: branch, by: 'branch' };
  // ブランチの名前を変えた PR と、閉じた直後に始まった回。それも無ければ、読んでいない PR の回とみなす
  const pr = open[0] ?? having.findLast((one) => own(one) && one.created <= run.start);
  return pr === undefined ? null : { pr, by: 'sha' };
}

/** PR に結べた回だけを、入力の順で返す */
export function linksOf<R extends PullRun>(
  pulls: readonly Linkable[],
  pullRuns: readonly R[],
): Link<R>[] {
  const having = new Map<string, Linkable[]>();
  pulls.forEach((pr) => {
    pr.shas.forEach((sha) => {
      having.set(sha, [...(having.get(sha) ?? []), pr]);
    });
  });
  const named = Map.groupBy(pulls, ({ branch }) => branch);
  return pullRuns.flatMap((run): Link<R>[] => {
    const link = linkOf(run, having.get(run.sha) ?? [], named.get(run.branch) ?? []);
    return link === null ? [] : [{ run, pull: link.pr.number, by: link.by }];
  });
}

export function runsByPullOf<R extends PullRun>(
  pulls: readonly Linkable[],
  pullRuns: readonly R[],
): Map<number, R[]> {
  const byPull = Map.groupBy(linksOf(pulls, pullRuns), ({ pull }) => pull);
  return new Map([...byPull].map(([pull, links]) => [pull, links.map(({ run }) => run)]));
}

export function checksOf(
  pulls: readonly Pull[],
  mainRuns: readonly Result[],
  pullRuns: readonly PullRun[],
): Map<number, Checks> {
  const out = new Map<number, Checks>(
    pulls.map((pr) => [pr.number, { fails: null, brokeMain: null }]),
  );
  runsByPullOf(pulls, pullRuns.filter(decided)).forEach((runs, number) => {
    const row = out.get(number);
    if (row !== undefined) row.fails = runs.filter((run) => run.conclusion === 'failure').length;
  });
  const ran = mainRuns.filter(decided);
  const failed = new Set(ran.filter((run) => run.conclusion === 'failure').map((run) => run.sha));
  const judged = new Set(ran.map((run) => run.sha));
  pulls.forEach((pr) => {
    const row = out.get(pr.number);
    if (row !== undefined && pr.merged !== null && judged.has(pr.mergeSha))
      row.brokeMain = failed.has(pr.mergeSha);
  });
  return out;
}
