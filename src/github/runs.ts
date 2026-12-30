/** CI の回を、指標で使う形にする。 */
import type { JobData, RunData } from '../data/types.ts';
import { minutes } from '../time.ts';

export type Job = JobData;
/** やり直す前の、1 回目の結果 */
export type FirstTry = { conclusion: string; end: number; jobs: Job[] };

export type Run = {
  id: number;
  /** ワークフローの名前 */
  workflow: string;
  /** 何回目か。やり直すと増え、end だけが新しくなる */
  attempt: number;
  sha: string;
  branch: string;
  /** そのブランチがあるリポジトリ。消えたフォークなら null */
  headRepo: string | null;
  start: number;
  /** 分からなければ、始まりと同じ */
  end: number;
  /** end が分かっている。かかった時間は、これが true の回だけで測る */
  timed: boolean;
  conclusion: string;
};
/** 既定ブランチが赤かった区間。落ちた回の終わりから、次に通った回の終わりまで。続いていれば null */
export type Red = { from: number; minutes: number | null };

export function redSpans(mainRuns: readonly Pick<Run, 'start' | 'end' | 'conclusion'>[]): Red[] {
  const out: Red[] = [];
  let from: number | null = null;
  // oxlint-disable-next-line no-restricted-syntax -- いつから赤いかを持って、古い順に進む
  for (const run of mainRuns) {
    if (run.conclusion === 'failure') from ??= run.end;
    else if (run.conclusion === 'success' && from !== null && run.end > from) {
      out.push({ from, minutes: minutes(from, run.end) });
      from = null;
    }
  }
  if (from !== null) out.push({ from, minutes: null });
  return out;
}

/** 時間切れと、始められなかった回も、落ちた回に数える */
const FAILED = new Set(['timed_out', 'startup_failure']);
export const outcomeOf = (conclusion: string | null): string =>
  conclusion === null ? 'in_progress' : FAILED.has(conclusion) ? 'failure' : conclusion;
export const toRun = (run: RunData): Run => ({
  id: run.id,
  workflow: run.workflow,
  attempt: run.attempt,
  sha: run.sha,
  branch: run.branch,
  headRepo: run.headRepo,
  start: run.createdAt,
  end: run.endedAt ?? run.startedAt,
  timed: run.endedAt !== null,
  conclusion: outcomeOf(run.conclusion),
});

/**
 * 始められるようになってからこの時間までに終わったジョブは、CI の終わりを決めたとみなさない（ミリ秒）。
 * 「全部通ったか」を見るだけのジョブはいつも最後に終わり、本当に長いジョブを隠すため
 */
const QUICK = 60_000;
/** CI の終わりを決めたジョブ。どれもすぐ終わっていれば、その中の最後のもの */
export function lastOf(jobs: readonly Job[]): Job | undefined {
  const slow = jobs.filter((job) => job.end - job.queued > QUICK);
  return (slow.length > 0 ? slow : jobs).toSorted((a, b) => b.end - a.end)[0];
}
