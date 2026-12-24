/** CI の回の中のジョブを読む。終わった回は変わらないので控える。 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { list, str, time } from '../json.ts';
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

const CACHE_VERSION = 2;

export async function readJobs(
  api: Api,
  base: string,
  cache: string,
  run: { id: number; attempt: number; conclusion: string },
): Promise<Job[]> {
  const file = join(cache, `run-${run.id}-${run.attempt}.json`);
  const cached = await readFile(file, 'utf8').then(
    (text) => JSON.parse(text) as { version: number; jobs: Job[] },
    () => null,
  );
  if (cached?.version === CACHE_VERSION) return cached.jobs;
  const rows = await pages(api, `${base}/actions/runs/${run.id}/jobs`, 5, 'jobs');
  const jobs = rows.flatMap((row) => {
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
  if (run.conclusion !== 'in_progress') {
    await mkdir(cache, { recursive: true });
    await writeFile(file, JSON.stringify({ version: CACHE_VERSION, jobs }));
  }
  return jobs;
}
