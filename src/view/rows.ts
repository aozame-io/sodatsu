/** PR と CI を 1 本ずつの行にする。題名と時刻が入るので、画面に渡すのは内側向けのレポートだけ。 */
import { RateLimitError } from '../github/client.ts';
import { linksOf } from '../github/links.ts';
import type { Repo } from '../github/repo.ts';
import type { Run } from '../github/runs.ts';
import { sum } from '../math.ts';
import { brokeBy, landed } from '../plugins/direct.ts';
import { firstPass, lines } from '../plugins/shared.ts';
import { pieces, type StallState } from '../plugins/stalls.ts';
import type { Weight } from '../rules.ts';
import { minutes } from '../time.ts';

export type PullRow = {
  /** このレポートの中で重ならない番号。リポジトリが 1 つなら number と同じ */
  id: number;
  repo: string;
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
  /** その間に何を待っていたか。「マージの停滞」の節と同じ分け方 */
  spent: { state: StallState; minutes: number }[];
  /** PR の CI が落ちた回数。走っていなければ null */
  fails: number | null;
  brokeMain: boolean | null;
  firstPass: boolean | null;
};
export type RunRow = {
  repo: string;
  start: number;
  minutes: number;
  ok: boolean;
  /** やり直していなくて、終わりの時刻が分かる。時間を測るのは、一度で通った回だけ */
  once: boolean;
  /** PR の id */
  pull: number | null;
};
/** PR を使わずに、既定ブランチへ入れた変更 */
type DirectRow = {
  repo: string;
  sha: string;
  title: string;
  at: number;
  /** 入れた後の既定ブランチの CI を落としたか */
  broke: boolean | null;
};
export type Rows = {
  /** まとめでは null */
  repo: string | null;
  /** まとめで、リポジトリごとに違えば「既定ブランチ」 */
  branch: string;
  now: number;
  tz: number;
  /** いちばん古い PR を開いた時刻 */
  first: number;
  pulls: PullRow[];
  pullRuns: RunRow[];
  mainRuns: RunRow[];
  red: { repo: string; from: number; to: number | null }[];
  releases: { repo: string; at: number }[];
  /** 古い順。PR があるリポジトリでは、最初の PR を開いた後のもの */
  direct: DirectRow[];
};

/** 画面に渡す、直接入れた変更の数。新しい方から */
const MOST_DIRECT = 2000;

async function directOf(repo: Repo, first: number): Promise<DirectRow[]> {
  const found = await landed(repo).catch((error: unknown) => {
    if (error instanceof RateLimitError) throw error;
    // コミットを読めなかったことは、注意に出る。PR の画面は、無くても出せる
    return [];
  });
  const results = Map.groupBy(await repo.mainRuns(), ({ sha }) => sha);
  return found
    .filter(({ pull, commit, at }) => pull === null && !commit.merge && at >= first)
    .slice(-MOST_DIRECT)
    .map(({ commit, at }) => ({
      repo: repo.name,
      sha: commit.sha,
      title: commit.message.split('\n', 1)[0] ?? '',
      at,
      broke: brokeBy((results.get(commit.sha) ?? []).map(({ conclusion }) => conclusion)),
    }));
}

const runs = (
  repo: string,
  all: readonly Run[],
  pull: (run: Run) => number | undefined,
): RunRow[] =>
  all
    .filter((run) => run.conclusion === 'success' || run.conclusion === 'failure')
    .map((run) => ({
      repo,
      start: run.start,
      minutes: minutes(run.start, run.end),
      ok: run.conclusion === 'success',
      once: run.attempt === 1 && run.timed,
      pull: pull(run) ?? null,
    }));

/** titles は、題名の入る行も画面に渡すか。渡さなければ、直接入れた変更を読まない */
export async function rowsOf(repo: Repo, now: number, tz: number, titles = true): Promise<Rows> {
  const pulls = await repo.pulls();
  const opened = pulls.reduce((a, pr) => Math.min(a, pr.created), now);
  const direct = titles ? await directOf(repo, pulls.length === 0 ? 0 : opened) : [];
  const checks = await repo.checks();
  const releases = await repo.releases();
  const pullOfRun = new Map(
    linksOf(pulls, await repo.pullRuns()).map(({ run, pull }) => [run.id, pull]),
  );
  const mergedAs = new Map(pulls.map((pr) => [pr.mergeSha, pr.number]));
  const red = await repo.red();
  const byPull = await repo.runsByPull();
  return {
    repo: repo.name,
    branch: repo.branch,
    now,
    tz,
    first: Math.min(opened, direct[0]?.at ?? now),
    pulls: pulls.flatMap((pr) => {
      if (pr.merged === null) return [];
      const check = checks.get(pr.number);
      const { merged } = pr;
      return [
        {
          id: pr.number,
          repo: repo.name,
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
          spent: [
            ...Map.groupBy(pieces(pr, byPull.get(pr.number) ?? [], red, now), ({ state }) => state),
          ].map(([state, list]) => ({
            state,
            minutes: sum(list.map(({ from, to }) => minutes(from, to))),
          })),
          fails: check?.fails ?? null,
          brokeMain: check?.brokeMain ?? null,
          firstPass: firstPass(check),
        },
      ];
    }),
    pullRuns: runs(repo.name, await repo.pullRuns(), (run) => pullOfRun.get(run.id)),
    mainRuns: runs(repo.name, await repo.mainRuns(), (run) => mergedAs.get(run.sha)),
    red: red.map(({ from, minutes: long }) => ({
      repo: repo.name,
      from,
      to: long === null ? null : from + long * 60_000,
    })),
    releases: releases.map((at) => ({ repo: repo.name, at })),
    direct,
  };
}
