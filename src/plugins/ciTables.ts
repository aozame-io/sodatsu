/** CI の実行とジョブの、ボードで集計する表。 */
import type { Table } from '../bi/table.ts';
import { runUrl } from './shared.ts';

export type Row = {
  id: number;
  attempt: number;
  event: string;
  branch: string;
  name: string;
  start: number;
  ok: boolean;
  minutes: number | null;
};
export type JobRow = {
  run: number;
  workflow: string;
  job: string;
  name: string;
  at: number;
  ok: boolean;
  minutes: number;
  wait: number;
};
export const runsTable = (runs: readonly Row[], repo: { name: string; branch: string }): Table => ({
  id: 'ci-runs',
  title: 'CI の実行',
  about:
    'CI の 1 回が 1 行。取り消した回と、まだ終わっていない回は入らない。きっかけは問わない。push の回だけを数える「既定ブランチの CI」の数字とは、違うことがある。',
  time: 'at',
  link: 'url',
  columns: [
    { id: 'workflow', title: 'ワークフロー', type: 'text' },
    { id: 'event', title: 'きっかけ', type: 'text' },
    { id: 'branch', title: 'ブランチ', type: 'text' },
    { id: 'main', title: '既定ブランチ', type: 'flag' },
    { id: 'at', title: '始まり', type: 'time' },
    { id: 'ok', title: '通った', type: 'flag' },
    { id: 'fell', title: '落ちた', type: 'flag' },
    { id: 'minutes', title: 'かかった時間', type: 'number', unit: '分' },
    { id: 'attempt', title: '何回目か', type: 'number' },
    { id: 'url', title: 'URL', type: 'text' },
  ],
  rows: runs.map((run) => [
    run.name,
    run.event,
    run.branch,
    run.branch === repo.branch && !run.event.startsWith('pull_request'),
    run.start,
    run.ok,
    !run.ok,
    run.minutes,
    run.attempt,
    runUrl(repo.name, run.id),
  ]),
});

export const jobsTable = (
  jobs: { rows: readonly JobRow[]; read: number; label: string },
  repo: string,
): Table => ({
  id: 'ci-jobs',
  title: 'CI のジョブ',
  about: `ジョブの 1 回が 1 行。直近${jobs.label}から選んだ ${jobs.read} 回の CI の分だけ。`,
  time: 'at',
  link: 'url',
  columns: [
    { id: 'workflow', title: 'ワークフロー', type: 'text' },
    { id: 'job', title: 'ジョブ', type: 'text' },
    { id: 'at', title: '始まり', type: 'time' },
    { id: 'ok', title: '通った', type: 'flag' },
    { id: 'fell', title: '落ちた', type: 'flag' },
    { id: 'minutes', title: 'かかった時間', type: 'number', unit: '分' },
    { id: 'wait', title: '始まるまでの待ち', type: 'number', unit: '秒' },
    { id: 'url', title: 'URL', type: 'text' },
  ],
  rows: jobs.rows.map((job) => [
    job.workflow,
    job.job,
    job.at,
    job.ok,
    !job.ok,
    job.minutes,
    job.wait,
    runUrl(repo, job.run),
  ]),
});
