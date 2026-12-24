/** CI の回の中のジョブと、やり直す前の 1 回目を読む。終わった回は変わらないので控える。 */
import { join } from 'node:path';

import { type Json, list, rec, str, time } from '../json.ts';
import { keep, kept } from './cache.ts';
import { type Api, pages } from './client.ts';

export type Job = {
  name: string;
  /** 始められるようになった時刻。`needs` で待つジョブは、待つ相手が終わったとき */
  queued: number;
  start: number;
  end: number;
  conclusion: string;
  /** 落ちた手順の名前。落ちていなければ null */
  failedStep: string | null;
};

/** やり直す前の、1 回目の結果 */
export type FirstTry = { conclusion: string; end: number; jobs: Job[] };

const CACHE_VERSION = 2;

function toJobs(rows: readonly Json[]): Job[] {
  return rows.flatMap((row) => {
    const [queued, start, end] = [
      time(row, 'created_at'),
      time(row, 'started_at'),
      time(row, 'completed_at'),
    ];
    if (queued === null || start === null || end === null) return [];
    const failed = list(row['steps']).find((step) => str(step, 'conclusion') === 'failure');
    return [
      {
        name: str(row, 'name'),
        queued,
        start,
        end,
        conclusion: str(row, 'conclusion'),
        failedStep: failed === undefined ? null : str(failed, 'name'),
      },
    ];
  });
}

export async function readJobs(
  api: Api,
  base: string,
  cache: string,
  run: { id: number; attempt: number; conclusion: string },
): Promise<Job[]> {
  const file = join(cache, `run-${run.id}-${run.attempt}.json`);
  const cached = await kept<{ jobs: Job[] }>(file, CACHE_VERSION);
  if (cached !== null) return cached.jobs;
  const jobs = toJobs(await pages(api, `${base}/actions/runs/${run.id}/jobs`, 5, 'jobs'));
  if (run.conclusion !== 'in_progress') await keep(file, CACHE_VERSION, { jobs });
  return jobs;
}

/** やり直した回の 1 回目。GitHub の一覧には、最後の結果しか残らない */
export async function readFirstTry(
  api: Api,
  base: string,
  cache: string,
  id: number,
): Promise<FirstTry> {
  const file = join(cache, `run-${id}-first.json`);
  const cached = await kept<FirstTry>(file, 1);
  if (cached !== null) return cached;
  const path = `${base}/actions/runs/${id}/attempts/1`;
  const [about, rows] = await Promise.all([api(path).then(rec), pages(api, `${path}/jobs`, 5, 'jobs')]);
  const jobs = toJobs(rows);
  const ends = jobs.map(({ end }) => end);
  const first = {
    conclusion: str(about, 'conclusion'),
    end: ends.length > 0 ? Math.max(...ends) : (time(about, 'updated_at') ?? 0),
    jobs,
  };
  await keep(file, 1, first);
  return first;
}
