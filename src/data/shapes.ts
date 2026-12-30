/** GitHub の答えの 1 行を、データの形にする。 */
import { type Json, list, num, rec, str, time } from '../json.ts';
import { parseWork } from './aiWork.ts';
import type { Detail } from './bulk.ts';
import type { Account, CommitData, FileData, JobData, PullData, RunData } from './types.ts';

export const accountOf = (user: unknown): Account => ({
  login: str(rec(user), 'login'),
  bot: str(rec(user), 'type') === 'Bot',
});
export const maybeAccount = (user: unknown): Account | null =>
  str(rec(user), 'login') === '' ? null : accountOf(user);
export const names = (rows: unknown, key: string): string[] =>
  list(rows).map((row) => str(row, key));
export const milestoneOf = (row: Json): number | null =>
  num(rec(row['milestone']), 'number') || null;

export const commitOf = (row: Json): CommitData => {
  const commit = rec(row['commit']);
  return {
    sha: str(row, 'sha'),
    author: maybeAccount(row['author']),
    authorName: str(rec(commit['author']), 'name'),
    authoredAt: time(rec(commit['author']), 'date'),
    committedAt: time(rec(commit['committer']), 'date'),
    merge: list(row['parents']).length > 1,
    message: str(commit, 'message'),
  };
};

export const fileOf = (row: Json): FileData => ({
  name: str(row, 'filename'),
  status: str(row, 'status'),
  additions: num(row, 'additions'),
  deletions: num(row, 'deletions'),
});

export const runOf = (row: Json): RunData => {
  const createdAt = time(row, 'created_at') ?? 0;
  const conclusion = str(row, 'conclusion') || null;
  return {
    id: num(row, 'id'),
    workflow: str(row, 'name'),
    // 組織の決まりで走るワークフローは、後ろに @ と版が付く
    file: str(row, 'path').split('@')[0] ?? '',
    event: str(row, 'event'),
    attempt: num(row, 'run_attempt') || 1,
    sha: str(row, 'head_sha'),
    branch: str(row, 'head_branch'),
    headRepo: str(rec(row['head_repository']), 'full_name') || null,
    conclusion,
    createdAt,
    startedAt: time(row, 'run_started_at') ?? createdAt,
    endedAt: conclusion === null ? null : time(row, 'updated_at'),
  };
};

export const jobOf = (row: Json): JobData[] => {
  const [queued, start, end] = [
    time(row, 'created_at'),
    time(row, 'started_at'),
    time(row, 'completed_at'),
  ];
  if (queued === null || start === null || end === null) return [];
  const failed = list(row['steps']).find((step) => str(step, 'conclusion') === 'failure');
  return [
    {
      id: num(row, 'id'),
      name: str(row, 'name'),
      queued,
      start,
      end,
      conclusion: str(row, 'conclusion'),
      failedStep: failed === undefined ? null : str(failed, 'name'),
      runner: Array.isArray(row['labels']) ? row['labels'].map(String) : [],
    },
  ];
};

/** 一覧だけで分かること */
export type Listed = Omit<PullData, keyof Detail | 'aiWork'>;

export function listedOf(row: Json): Listed {
  const [head, base] = [rec(row['head']), rec(row['base'])];
  const mergedAt = time(row, 'merged_at');
  const open = str(row, 'state') === 'open' ? 'open' : 'closed';
  return {
    number: num(row, 'number'),
    title: str(row, 'title'),
    body: str(row, 'body'),
    author: accountOf(row['user']),
    association: str(row, 'author_association'),
    state: mergedAt === null ? open : 'merged',
    draft: row['draft'] === true,
    labels: names(row['labels'], 'name'),
    milestone: milestoneOf(row),
    assignees: names(row['assignees'], 'login'),
    requestedReviewers: names(row['requested_reviewers'], 'login'),
    requestedTeams: names(row['requested_teams'], 'slug'),
    headBranch: str(head, 'ref'),
    headRepo: str(rec(head['repo']), 'full_name') || null,
    headSha: str(head, 'sha'),
    fork:
      head['repo'] === null ? null : num(rec(head['repo']), 'id') !== num(rec(base['repo']), 'id'),
    baseBranch: str(base, 'ref'),
    autoMerge: typeof row['auto_merge'] === 'object' && row['auto_merge'] !== null,
    createdAt: time(row, 'created_at') ?? 0,
    updatedAt: time(row, 'updated_at') ?? 0,
    closedAt: time(row, 'closed_at'),
    mergedAt,
    mergeSha: str(row, 'merge_commit_sha'),
  };
}

export function pullOf(listed: Listed, detail: Detail): PullData {
  const inCommits = detail.commits.flatMap(({ sha, message }) =>
    parseWork(message).map((work) => ({ ...work, sha })),
  );
  return {
    ...listed,
    ...detail,
    // コミットに書けないツールは、本文に書く。両方にあれば、同じ記録を 2 回数えないようにコミットだけを見る
    aiWork:
      inCommits.length > 0
        ? inCommits
        : parseWork(listed.body).map((work) => ({ ...work, sha: null })),
  };
}

/** そのまま持つ */
export const raw = (row: Json): Json => row;
