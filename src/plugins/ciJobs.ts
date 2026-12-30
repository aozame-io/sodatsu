/** CI のジョブごとの時間。「CI の時間」が使う。 */
import type { Repo } from '../github/repo.ts';
import { type Job, lastOf, type Run } from '../github/runs.ts';
import { median, percent, quantile, round1, sum } from '../math.ts';
import { inside, type Span } from '../period.ts';
import { minutes } from '../time.ts';

/** ジョブを読む回の数。期間ごとに 1 回ずつ API を呼ぶので、多ければ間を空けて選ぶ */
const SAMPLE = 50;

/** ジョブまで読んだ回 */
export type Detailed = {
  /** どのジョブも動いていなかった秒 */
  idle: number;
  /** wait は秒、work は分 */
  jobs: { name: string; wait: number; work: number; last: boolean }[];
};

/** 端から端まで、同じ間隔で limit 個まで選ぶ。新しい方に偏らせない */
export function spread<T>(items: readonly T[], limit: number): T[] {
  if (items.length <= limit) return [...items];
  return Array.from({ length: limit }, (_, i) =>
    Math.round((i * (items.length - 1)) / (limit - 1)),
  ).flatMap((at) => items.slice(at, at + 1));
}

/** 始まりから終わりまでのうち、どのジョブも動いていなかった時間（ミリ秒） */
export function idleOf(start: number, end: number, jobs: readonly Job[]): number {
  let idle = 0;
  let until = start;
  // oxlint-disable-next-line no-restricted-syntax -- 重なりを除くため、ここまでの終わりを持って進む
  for (const job of jobs.toSorted((a, b) => a.start - b.start)) {
    idle += Math.max(0, Math.min(job.start, end) - until);
    until = Math.max(until, job.end);
  }
  return idle + Math.max(0, end - until);
}

export async function detailOf(repo: Repo, runs: readonly Run[], span: Span): Promise<Detailed[]> {
  const chosen = spread(
    runs.filter((run) => inside(run.start, span)),
    SAMPLE,
  );
  const jobs = await repo.jobs(chosen);
  return chosen.map((run, i) => {
    const ran = (jobs[i] ?? []).filter((job) => job.conclusion === 'success');
    const end = lastOf(ran)?.end;
    return {
      idle: idleOf(run.start, run.end, ran) / 1000,
      jobs: ran.map((job) => ({
        name: repo.options.ci === undefined ? `${run.workflow} / ${job.name}` : job.name,
        wait: (job.start - job.queued) / 1000,
        work: minutes(job.start, job.end),
        last: job.end === end,
      })),
    };
  });
}

export function byJob(runs: readonly Detailed[]) {
  const groups = Map.groupBy(
    runs.flatMap((run) => run.jobs),
    (job) => job.name,
  );
  return [...groups]
    .map(([name, jobs]) => ({
      name,
      count: jobs.length,
      work: round1(median(jobs.map((job) => job.work))),
      p75: round1(
        quantile(
          jobs.map((job) => job.work),
          0.75,
        ),
      ),
      wait: round1(median(jobs.map((job) => job.wait))),
      last: percent(jobs.filter((job) => job.last).length, jobs.length),
    }))
    .toSorted((a, b) => (b.work ?? 0) - (a.work ?? 0));
}

export const idle = (runs: readonly Detailed[]): number | null =>
  round1(median(runs.map((run) => run.idle)));
/** ジョブを全部足した時間 */
export const machine = (runs: readonly Detailed[]): number | null =>
  round1(median(runs.map((run) => sum(run.jobs.map((job) => job.work)))));
