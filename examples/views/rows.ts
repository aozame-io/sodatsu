/** 画面に渡す行。PR と CI を 1 本ずつ渡し、数えるのは画面の中でする（期間やしきい値を、開いたまま変えられるように）。 */
import type { Pull } from '../../src/github/pulls.ts';
import { pullOf, type Repo, type Run } from '../../src/github/repo.ts';
import type { Weight } from '../../src/rules.ts';
import { firstPass, lines } from '../../src/plugins/shared.ts';
import { minutes } from '../../src/time.ts';

export type PullRow = {
  number: number;
  title: string;
  viewpoint: string;
  weight: Weight;
  lines: number;
  files: number;
  firstCommit: number | null;
  created: number;
  merged: number;
  /** マージの後で最初に出たリリース */
  released: number | null;
  /** 開いてからマージまでの分 */
  wait: number;
  /** PR の CI が落ちた回数。走っていなければ null */
  fails: number | null;
  brokeMain: boolean | null;
  firstPass: boolean | null;
};
export type RunRow = {
  start: number;
  minutes: number;
  ok: boolean;
  /** やり直していない。時間を測るのは、一度で通った回だけ */
  once: boolean;
  pull: number | null;
};
export type Rows = {
  repo: string;
  branch: string;
  now: number;
  tz: number;
  /** いちばん古い PR を開いた時刻 */
  first: number;
  pulls: PullRow[];
  pullRuns: RunRow[];
  mainRuns: RunRow[];
  red: { from: number; to: number | null }[];
  releases: number[];
};

export async function rowsOf(repo: Repo, now: number, tz: number): Promise<Rows> {
  const pulls = await repo.pulls();
  const checks = await repo.checks();
  const releases = await repo.releases();
  const having = new Map<string, Pull[]>();
  for (const pr of pulls)
    for (const sha of pr.shas) having.set(sha, [...(having.get(sha) ?? []), pr]);
  const mergedAs = new Map(pulls.map((pr) => [pr.mergeSha, pr.number]));
  const runs = (all: readonly Run[], pull: (run: Run) => number | undefined): RunRow[] =>
    all
      .filter((run) => run.conclusion === 'success' || run.conclusion === 'failure')
      .map((run) => ({
        start: run.start,
        minutes: minutes(run.start, run.end),
        ok: run.conclusion === 'success',
        once: run.attempt === 1,
        pull: pull(run) ?? null,
      }));
  return {
    repo: repo.name,
    branch: repo.branch,
    now,
    tz,
    first: pulls.reduce((a, pr) => Math.min(a, pr.created), now),
    pulls: pulls.flatMap((pr) => {
      if (pr.merged === null) return [];
      const check = checks.get(pr.number);
      const { merged } = pr;
      return [
        {
          number: pr.number,
          title: pr.title,
          viewpoint: pr.viewpoint,
          weight: pr.weight,
          lines: lines(pr),
          files: pr.netFiles,
          firstCommit: pr.firstCommit,
          created: pr.created,
          merged,
          released: releases.find((at) => at >= merged) ?? null,
          wait: minutes(pr.created, merged),
          fails: check?.fails ?? null,
          brokeMain: check?.brokeMain ?? null,
          firstPass: firstPass(check),
        },
      ];
    }),
    pullRuns: runs(await repo.pullRuns(), (run) => pullOf(run, having.get(run.sha) ?? [])?.number),
    mainRuns: runs(await repo.mainRuns(), (run) => mergedAs.get(run.sha)),
    red: (await repo.red()).map(({ from, minutes: long }) => ({
      from,
      to: long === null ? null : from + long * 60_000,
    })),
    releases,
  };
}
