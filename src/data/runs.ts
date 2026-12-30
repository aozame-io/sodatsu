/** CI の実行と、そのジョブを読む。 */
import { join } from 'node:path';

import { pool, ApiError, RateLimitError } from '../github/client.ts';
import { list, rec, str } from '../json.ts';
import { once } from '../once.ts';
import { HOUR } from '../time.ts';
import { cached } from './cache.ts';
import { jobOf, raw, runOf } from './shapes.ts';
import type { Source } from './source.ts';
import type { RunData, JobData, AttemptData, WorkflowData } from './types.ts';

/** GitHub の用意したランナーで、ジョブ 1 つが動ける長さ。これより長い回は、終わりの時刻を疑う */
const LONGEST = 6 * HOUR;
/** 終わりの時刻を直す回の数の上限。1 回につき 1 度 API を呼ぶので、新しい方から */
const MAX_SETTLED = 300;
/** ジョブが動かないまま終わった回。かかった時間は無い */
const IDLE: ReadonlySet<string | null> = new Set([
  'skipped',
  'action_required',
  'startup_failure',
  'stale',
]);
const isUsed = ({ event }: RunData): boolean =>
  event === 'push' || event.startsWith('pull_request');
/** 終わっていない回を読み直しに行く長さ。もっと古いものは、承認を待ったままなどで、もう終わらないことが多い */
const WAITING = 72 * HOUR;
/** いまの状態だけを見るときに読む、回の数 */
const RECENT = 300;
/** ジョブの控えの形の版 */
const JOBS = '5';

export function openRuns({ api, base, options, gap, reading, pages, all, each }: Source) {
  const { cache } = options;
  const readJobs = async (
    id: number,
    attempt: number,
  ): Promise<{ rows: JobData[]; cut: boolean }> => {
    const path = `actions/runs/${id}/attempts/${attempt}/jobs`;
    const got = await pages(path, { id: 'id', key: 'jobs', shape: jobOf });
    return { rows: got.rows.flat(), cut: got.cut };
  };
  const jobsFile = (id: number, attempt: number): string =>
    join(cache, `jobs-${id}-${attempt}.json`);

  /**
   * 終わりの時刻に使う updated_at は、終わって何か月か経つと GitHub が動かす（ログを消すときなど）。
   * 長すぎる回は、最後のジョブの終わりで直す。直せなければ、分からない（null）とする
   */
  const settled = async (runs: RunData[]): Promise<RunData[]> => {
    const odd = runs.filter(
      ({ startedAt, endedAt }) => endedAt !== null && endedAt - startedAt > LONGEST,
    );
    const ends = new Map<number, number>();
    const worked = odd.filter(({ conclusion }) => !IDLE.has(conclusion)).toReversed();
    // 指標に使う PR と push の回を先に読む。定期の回などは後
    const [used, rest] = [worked.filter(isUsed), worked.filter((run) => !isUsed(run))];
    await pool([...used, ...rest].slice(0, MAX_SETTLED), 8, async ({ id, attempt }) => {
      try {
        const jobs = await cached(jobsFile(id, attempt), JOBS, async () => {
          const allJobs = await readJobs(id, attempt);
          return allJobs.rows;
        });
        if (jobs.length > 0) ends.set(id, Math.max(...jobs.map(({ end }) => end)));
      } catch (error) {
        // 古い回のジョブは、消えていることがある
        if (!(error instanceof ApiError) || ![404, 410].includes(error.status)) throw error;
      }
    });
    const lost = worked.filter(({ id }) => !ends.has(id)).length;
    if (lost > 0)
      gap(
        'runs',
        'limit',
        `古い ${lost.toLocaleString('ja-JP')} 回は、GitHub の記録で終わりの時刻がずれていて直せなかった（直すのは ${MAX_SETTLED} 回まで）ので、かかった時間に入れていない`,
      );
    const wrong = new Set(odd);
    return runs.map((run) =>
      wrong.has(run) ? { ...run, endedAt: ends.get(run.id) ?? null } : run,
    );
  };

  // event や branch で絞ると 1,000 件までしか返らないので、絞らずに読む
  const runsOf = new Map<string, Promise<RunData[]>>();
  const runs = (file?: string): Promise<RunData[]> => {
    const from = file === undefined ? 'actions/runs' : `actions/workflows/${file}/runs`;
    const got =
      runsOf.get(from) ??
      reading('runs', async () => {
        const rows = await all('runs', from, {
          id: 'id',
          key: 'workflow_runs',
          at: 'created_at',
          shape: runOf,
          // 終わっていなかった回の結果も、読み直す
          changed: (had) => ({
            path: from,
            at: 'created_at',
            from: Math.min(
              ...had.flatMap(({ conclusion, createdAt }) =>
                conclusion === null && createdAt > Date.now() - WAITING ? [createdAt] : [],
              ),
            ),
          }),
        });
        return settled(rows.toSorted((a, b) => a.createdAt - b.createdAt));
      });
    if (file !== undefined) gap('runs', 'setting', `${file} だけ`);
    runsOf.set(from, got);
    return got;
  };

  const branchRuns = async (branch: string): Promise<RunData[]> => {
    const path = `actions/runs?branch=${encodeURIComponent(branch)}`;
    const { rows } = await pages(path, {
      id: 'id',
      key: 'workflow_runs',
      max: RECENT,
      shape: runOf,
    });
    return rows.toSorted((a, b) => a.createdAt - b.createdAt);
  };
  const workflows = once(async (): Promise<WorkflowData[]> => {
    try {
      const [{ rows }, files] = [
        await pages('actions/workflows', { id: 'id', key: 'workflows', shape: raw }),
        list(await api(`${base}/contents/.github/workflows`)).map((file) => str(file, 'path')),
      ];
      return rows.map((row) => {
        const file = str(row, 'path');
        // dynamic/ で始まるものは GitHub が用意したもので、ファイルが無い
        const gone = file.startsWith('.github/workflows/') && !files.includes(file);
        return { file, stopped: str(row, 'state').startsWith('disabled'), gone };
      });
    } catch (error) {
      // 無くても、いまの状態は出せる。消えたワークフローが混じるだけ
      if (error instanceof ApiError && !(error instanceof RateLimitError)) return [];
      throw error;
    }
  });

  const attempts = each(
    'attempts',
    ({ id, attempt }: { id: number; attempt: number }) => `attempt-${id}-${attempt}`,
    ({ id, attempt }) =>
      cached(join(cache, `attempt-${id}-${attempt}.json`), '1', async (): Promise<AttemptData> => {
        const row = runOf(rec(await api(`${base}/actions/runs/${id}/attempts/${attempt}`)));
        const { conclusion, startedAt, endedAt } = row;
        return { run: id, attempt, conclusion, startedAt, endedAt };
      }),
  );
  const jobs = each(
    'jobs',
    ({ id, attempt }: { id: number; attempt: number; conclusion: string | null }) =>
      `${id}-${attempt}`,
    ({ id, attempt, conclusion }) => {
      const key = conclusion === null || conclusion === 'in_progress' ? null : JOBS;
      return cached(jobsFile(id, attempt), key, async () => {
        const { rows, cut } = await readJobs(id, attempt);
        if (cut)
          gap(
            'jobs',
            'limit',
            `新しい方から ${rows.length.toLocaleString('ja-JP')} 件だけの回がある`,
          );
        return rows;
      });
    },
  );
  return { runs, branchRuns, workflows, attempts, jobs };
}
