/** 落ちた回と、そのログの要点。1 回につき、ジョブの一覧とログで 2 度 API を呼ぶ。 */
import { join } from 'node:path';

import { ApiError, pool, RateLimitError } from '../github/client.ts';
import { cached } from './cache.ts';
import { gistOf } from './logs.ts';
import type { openRuns } from './runs.ts';
import type { Source } from './source.ts';
import type { FailureData, JobData, RunData } from './types.ts';

/** 読む回の数。新しい方から */
const MOST = 60;
/** 拾い方や伏せ方を変えたら上げる */
const GIST = '1';

const FELL: ReadonlySet<string | null> = new Set(['failure', 'timed_out']);
/** 落ちた回と、やり直して通った回の 1 回目 */
const triesOf = (runs: readonly RunData[]): RunData[] =>
  runs.flatMap((run) => {
    if (FELL.has(run.conclusion)) return [run];
    return run.attempt > 1 && run.conclusion === 'success' ? [{ ...run, attempt: 1 }] : [];
  });
/** 最初に落ちたジョブ。「全部通ったか」を見るだけのジョブは後に落ちるので、入らない */
const firstOf = (jobs: readonly JobData[]): JobData | undefined =>
  jobs.filter(({ conclusion }) => FELL.has(conclusion)).toSorted((a, b) => a.end - b.end)[0];

export function openFailures(
  { base, options: { cache, download }, gap, reading }: Source,
  { runs, jobs }: Pick<ReturnType<typeof openRuns>, 'runs' | 'jobs'>,
) {
  let lost = 0;
  const gistIn = async (id: number): Promise<string[] | null> => {
    try {
      return await cached(join(cache, `log-${id}.json`), GIST, async () => {
        if (download === undefined) throw new Error('ログを読む手段が無い');
        const bytes = await download(`${base}/actions/jobs/${id}/logs`);
        return gistOf(Buffer.from(bytes).toString('utf8'));
      });
    } catch (error) {
      // 消えたログは、ジョブと手順だけを出す。権限が無いときは、どれも読めない
      if (!(error instanceof ApiError) || error instanceof RateLimitError) throw error;
      lost += 1;
      return null;
    }
  };
  /** file（`ci.yml`）を渡すと、そのワークフローだけ。新しい順 */
  const failures = (file?: string): Promise<FailureData[]> =>
    reading('failures', async () => {
      const all = await runs(file);
      const fell = triesOf(all).toReversed();
      const chosen = fell.slice(0, MOST);
      if (fell.length > MOST) gap('failures', 'limit', `新しい方から ${MOST} 回だけ`);
      const lists = await jobs(chosen);
      const found = chosen.flatMap((run, i) => {
        const job = firstOf(lists[i] ?? []);
        return job === undefined ? [] : [{ run, job }];
      });
      const readable = download === undefined ? [] : found.filter(({ job }) => job.id !== 0);
      const read = await pool(readable, 8, ({ job }) => gistIn(job.id));
      const lines = new Map(readable.map(({ job }, i) => [job.id, read[i] ?? null]));
      if (lost > 0)
        gap('failures', 'limit', `ログ ${lost} 個は、消えているか、読む権限が無いので読めない`);
      return found.map(({ run, job }) => ({
        run: run.id,
        attempt: run.attempt,
        workflow: run.workflow,
        event: run.event,
        branch: run.branch,
        at: job.end,
        job: job.name,
        step: job.failedStep,
        timedOut: job.conclusion === 'timed_out',
        lines: lines.get(job.id) ?? null,
      }));
    });
  return { failures };
}
