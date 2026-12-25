/**
 * GitHub からデータを取る。何度呼んでも、同じものを読むのは 1 回だけ。
 * 取れなかったものは coverage() に残す。黙って欠かさない。
 */
import { join } from 'node:path';

import {
  type Api,
  ApiError,
  type Download,
  type Graph,
  pool,
  RateLimitError,
} from '../github/client.ts';
import { type Json, list, num, rec, str, time } from '../json.ts';
import { sum } from '../math.ts';
import { HOUR } from '../time.ts';
import { parseWork } from './aiWork.ts';
import { bulk, type Detail } from './bulk.ts';
import { cached, recall, save } from './cache.ts';
import { type Listing, openLists } from './lists.ts';
import { incidentOf, type OutsideFiles, readOutside, ticketOf } from './outside.ts';
import { artifacts, folder } from './results.ts';
import type {
  Account,
  AttemptData,
  CommentData,
  CommitData,
  Coverage,
  Dataset,
  DeploymentData,
  EventData,
  FileData,
  Gap,
  IncidentData,
  IssueData,
  JobData,
  LabelData,
  MainCommitData,
  MilestoneData,
  PullData,
  ReleaseData,
  RepoData,
  ResultData,
  ReviewData,
  RunData,
  TicketData,
} from './types.ts';

/**
 * CI が残したファイルの場所。artifacts は GitHub Actions の成果物の名前（正規表現でもよい）。
 * folder は手元のフォルダで、中に 1 回ずつ、コミットの sha か時刻（ISO 8601）を名前にしたフォルダを置く
 */
export type ResultsFrom = { artifacts?: string | RegExp; folder?: string };

export type DataOptions = {
  repo: string;
  /** これより前に始まったものは読まない */
  since: number | null;
  /** 読む PR の数の上限。新しい方から */
  maxPulls: number;
  /** ほかの一覧（CI の実行、コメントなど）の、種類ごとの上限。新しい方から。省くと 20000 */
  maxRows?: number;
  /** 控えのフォルダ */
  cache: string;
  /** CI が残したテスト結果とカバレッジの場所 */
  results?: ResultsFrom;
  /** GitHub の外の課題と障害のファイル */
  files?: OutsideFiles;
  /** 成果物を読む。省くと、成果物は読めない */
  download?: Download;
  /** PR をまとめて読む。省くと、1 本ずつ読む */
  graph?: Graph;
};

export type Data = {
  repo: RepoData;
  /** 番号の順 */
  pulls: () => Promise<PullData[]>;
  /** 古い順。file（`ci.yml`）を渡すと、そのワークフローだけ */
  runs: (file?: string) => Promise<RunData[]>;
  /** 何回目かを決めて読む。やり直すと、runs には最後の回しか残らない。1 つにつき 1 度 API を呼ぶ */
  attempts: (wanted: readonly { id: number; attempt: number }[]) => Promise<AttemptData[]>;
  /** 回ごとの、attempt 回目のジョブ。1 つにつき 1 度 API を呼ぶ。順番は入力と同じ */
  jobs: (
    runs: readonly { id: number; attempt: number; conclusion: string | null }[],
  ) => Promise<JobData[][]>;
  /** 既定ブランチのコミット。新しい順 */
  commits: () => Promise<MainCommitData[]>;
  /** コミットごとの、変えたファイル（3,000 個まで）。1 つにつき 1 度 API を呼ぶ。順番は入力と同じ */
  commitFiles: (shas: readonly string[]) => Promise<FileData[][]>;
  /** PR は入らない */
  issues: () => Promise<IssueData[]>;
  milestones: () => Promise<MilestoneData[]>;
  labels: () => Promise<LabelData[]>;
  events: () => Promise<EventData[]>;
  /** Issue と PR の会話と、PR の行へのレビューのコメント。本文は入らない */
  comments: () => Promise<CommentData[]>;
  /** PR 1 本につき 1 度 API を呼ぶ */
  reviews: () => Promise<ReviewData[]>;
  /** 出したものだけ。古い順 */
  releases: () => Promise<ReleaseData[]>;
  deployments: () => Promise<DeploymentData[]>;
  /** テスト結果とカバレッジ。古い順。設定に場所を書いていなければ空 */
  results: () => Promise<ResultData[]>;
  /** GitHub の外の課題。設定に場所を書いていなければ空 */
  tickets: () => Promise<TicketData[]>;
  /** GitHub の外の障害。古い順。設定に場所を書いていなければ空 */
  incidents: () => Promise<IncidentData[]>;
  /** ここまでに読んだものの、数と、取れなかったもの */
  coverage: () => Coverage[];
  /** 上限に当たらずに読み終えたら呼ぶ。続きのために残した一覧を消す */
  finish: () => Promise<void>;
  /** GitHub の REST を読む。道は `repos/<owner>/<name>/` から後ろ */
  api: (path: string) => Promise<unknown>;
};

const once = <T>(work: () => Promise<T>): (() => Promise<T>) => {
  let got: Promise<T> | undefined;
  return () => (got ??= work());
};

const accountOf = (user: unknown): Account => ({
  login: str(rec(user), 'login'),
  bot: str(rec(user), 'type') === 'Bot',
});
const maybeAccount = (user: unknown): Account | null =>
  str(rec(user), 'login') === '' ? null : accountOf(user);
const names = (rows: unknown, key: string): string[] => list(rows).map((row) => str(row, key));
const milestoneOf = (row: Json): number | null => num(rec(row['milestone']), 'number') || null;

const commitOf = (row: Json): CommitData => {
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

const fileOf = (row: Json): FileData => ({
  name: str(row, 'filename'),
  status: str(row, 'status'),
  additions: num(row, 'additions'),
  deletions: num(row, 'deletions'),
});

const runOf = (row: Json): RunData => {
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

const jobOf = (row: Json): JobData[] => {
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
      runner: Array.isArray(row['labels']) ? row['labels'].map(String) : [],
    },
  ];
};

/** 一覧だけで分かること */
type Listed = Omit<PullData, keyof Detail | 'aiWork'>;

function listedOf(row: Json): Listed {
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

function pullOf(listed: Listed, detail: Detail): PullData {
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
/** ジョブの控えの形の版 */
const JOBS = '4';

/** そのまま持つ */
const raw = (row: Json): Json => row;
/** 後から変わるもの。変わった順に並べて、前に読んだ後の分だけを読む */
const updated = (path: string) => () => ({
  path: `${path}&sort=updated&direction=desc`,
  at: 'updated_at',
});
/** 後から変わらないもの。増えた分だけを読む */
const added = (path: string) => () => ({ path, at: 'created_at' });

class UnsettledError extends Error {
  override name = 'UnsettledError';
}

export async function openData(api: Api, options: DataOptions): Promise<Data> {
  const base = `repos/${options.repo}`;
  const about = rec(await api(base));
  const { since, maxPulls, maxRows = 20_000, cache } = options;
  const repo: RepoData = {
    name: options.repo,
    defaultBranch: str(about, 'default_branch'),
    // 分からなければ、非公開とみなす
    private: about['private'] !== false,
    owner: str(rec(about['owner']), 'login'),
    createdAt: time(about, 'created_at') ?? 0,
    stars: num(about, 'stargazers_count'),
    forks: num(about, 'forks_count'),
    issues: about['has_issues'] !== false,
  };

  const covered = new Map<Dataset, Coverage>();
  const cover = (data: Dataset): Coverage => {
    const row = covered.get(data) ?? { data, count: null, gaps: [] };
    covered.set(data, row);
    return row;
  };
  const gap = (data: Dataset, kind: Gap['kind'], text: string): void => {
    const { gaps } = cover(data);
    if (!gaps.some((had) => had.text === text)) gaps.push({ kind, text });
  };
  const add = (data: Dataset, count: number): void => {
    const row = cover(data);
    row.count = (row.count ?? 0) + count;
  };
  /** 読めなかった訳を残してから投げる。訳には、リポジトリの名前を書かない */
  const explained = async <T>(data: Dataset, work: () => Promise<T>): Promise<T> => {
    try {
      return await work();
    } catch (error) {
      if (error instanceof RateLimitError) gap(data, 'failed', 'API の回数の上限に当たった');
      else if (error instanceof ApiError && [401, 403, 404, 410].includes(error.status))
        gap(
          data,
          'failed',
          `読めなかった（HTTP ${error.status}）。トークンの権限が足りないか、使っていない機能`,
        );
      else gap(data, 'failed', '読んでいる途中で落ちた');
      throw error;
    }
  };
  /** 読めた数も数える */
  const reading = async <T>(data: Dataset, work: () => Promise<T[]>): Promise<T[]> => {
    const rows = await explained(data, work);
    add(data, rows.length);
    return rows;
  };

  const lists = openLists(api, { base, since, maxRows, cache });
  const { pages } = lists;
  const all = async <T>(data: Dataset, path: string, listing: Listing<T>): Promise<T[]> => {
    const { rows, cut, total } = await (listing.changed === undefined
      ? pages(path, listing)
      : lists.kept(path, listing));
    if (since !== null && listing.at !== undefined)
      gap(data, 'setting', `${new Date(since).toISOString().slice(0, 10)} より後だけ`);
    const count = rows.length.toLocaleString('ja-JP');
    if (cut) gap(data, 'limit', `${listing.what ?? ''}新しい方から ${count} 件だけ`);
    else if (total !== Infinity && rows.length < total)
      gap(data, 'limit', `GitHub は ${total} 件と言うが、${rows.length} 件しか返さなかった`);
    return rows;
  };
  const simple = <T>(
    data: Dataset,
    path: string,
    listing: Omit<Listing<T[]>, 'shape'>,
    shape: (row: Json) => T[],
  ): (() => Promise<T[]>) =>
    once(() =>
      reading(data, async () => {
        const rows = await all(data, path, { ...listing, shape });
        return rows.flat();
      }),
    );

  /** 開き直して、また閉じた PR は読み直す */
  const detailOf = ({ number, closedAt }: Listed): [file: string, key: string | null] => [
    join(cache, `pull-${number}.json`),
    closedAt === null ? null : `4 ${new Date(closedAt).toISOString().replace('.000Z', 'Z')}`,
  ];
  /** 閉じた後のレビューもあるので、最後に動いた時刻を見る */
  const reviewsOf = ({ number, state, updatedAt }: Listed): [file: string, key: string | null] => [
    join(cache, `reviews-${number}.json`),
    state === 'open' ? null : `1 ${updatedAt}`,
  ];
  /** 閉じた PR のうち、控えに無いものをまとめて読んで控える。読めなかったものは、後で 1 本ずつ読む */
  const prepare = async (rows: readonly Listed[]): Promise<void> => {
    const { graph } = options;
    if (graph === undefined) return;
    const wanted = await pool(rows, 32, async (row) => {
      const [file, key] = detailOf(row);
      return key !== null && (await recall(file, key)) === undefined ? [row] : [];
    });
    const byNumber = new Map(wanted.flat().map((row) => [row.number, row]));
    await bulk(graph, options.repo, [...byNumber.keys()], async ({ number, detail, reviews }) => {
      const row = byNumber.get(number);
      if (row === undefined) return;
      const [[file, key], [reviewFile, reviewKey]] = [detailOf(row), reviewsOf(row)];
      if (key !== null) await save(file, key, detail);
      if (reviews !== null && reviewKey !== null) await save(reviewFile, reviewKey, reviews);
    });
  };

  const readDetail = (row: Listed): Promise<Detail> => {
    const { number } = row;
    const [file, closed] = detailOf(row);
    return cached(file, closed, async () => {
      const [single, commits, files] = await Promise.all([
        api(`${base}/pulls/${number}`).then(rec),
        // GitHub が返すのは、コミットは 250 個、ファイルは 3,000 個まで
        pages(`pulls/${number}/commits`, { id: 'sha', max: 250, shape: commitOf }),
        pages(`pulls/${number}/files`, { id: 'filename', max: 3000, shape: fileOf }),
      ]);
      return {
        mergedBy: maybeAccount(single['merged_by']),
        mergeable: closed === null ? str(single, 'mergeable_state') || null : null,
        commitCount: num(single, 'commits'),
        fileCount: num(single, 'changed_files'),
        additions: num(single, 'additions'),
        deletions: num(single, 'deletions'),
        commits: commits.rows,
        files: files.rows,
      };
    });
  };

  const pulls = once(() =>
    reading('pulls', async () => {
      const path = 'pulls?state=all&sort=created&direction=desc';
      const rows = await all('pulls', path, {
        id: 'number',
        at: 'created_at',
        max: maxPulls,
        shape: listedOf,
        changed: updated('pulls?state=all'),
      });
      await prepare(rows);
      let broken = 0;
      const got = await pool(rows, 8, async (row): Promise<PullData[]> => {
        try {
          return [pullOf(row, await readDetail(row))];
        } catch (error) {
          // 上限と権限は、どの PR でも同じ。1 本だけの不調なら、その PR だけを外して続ける
          const same = error instanceof ApiError && [401, 403].includes(error.status);
          if (error instanceof RateLimitError || same) throw error;
          broken += 1;
          return [];
        }
      });
      const found = got.flat().toSorted((a, b) => a.number - b.number);
      if (broken > 0 && found.length === 0) throw new Error('PR を 1 本も読めなかった');
      if (broken > 0)
        gap('pulls', 'failed', `${broken} 本は、読んでいる途中で落ちたので入っていない`);
      const short = found.filter((pr) => pr.commits.length < pr.commitCount);
      if (short.length > 0)
        gap(
          'pulls',
          'limit',
          `${short.length} 本は、コミットが 250 個で切れている（GitHub の上限）`,
        );
      const wide = found.filter((pr) => pr.files.length < pr.fileCount);
      if (wide.length > 0)
        gap(
          'pulls',
          'limit',
          `${wide.length} 本は、ファイルが 3,000 個で切れている（GitHub の上限）`,
        );
      return found;
    }),
  );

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

  /** 1 つにつき 1 度 API を呼ぶもの。同じものは 1 回しか読まない */
  const each = <I, R>(
    data: Dataset,
    nameOf: (item: I) => string,
    read: (item: I) => Promise<R>,
  ) => {
    const got = new Map<string, Promise<R>>();
    const one = async (item: I): Promise<R> => {
      const row = await explained(data, () => read(item));
      add(data, 1);
      return row;
    };
    return (items: readonly I[]): Promise<R[]> =>
      pool(items, 8, (item) => {
        const name = nameOf(item);
        const work = got.get(name) ?? one(item);
        got.set(name, work);
        return work;
      });
  };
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
  const commitFiles = each(
    'commitFiles',
    (sha: string) => sha,
    async (sha) => {
      const files = await cached(join(cache, `commit-${sha}.json`), '3', async () => {
        const listed = await pages(`commits/${sha}`, {
          id: 'filename',
          key: 'files',
          max: 3000,
          shape: fileOf,
        });
        return listed.rows;
      });
      if (files.length >= 3000)
        gap(
          'commitFiles',
          'limit',
          'ファイルが 3,000 個で切れているコミットがある（GitHub の上限）',
        );
      return files;
    },
  );

  const after = since === null ? '' : `&since=${new Date(since).toISOString()}`;
  const note = (kind: Gap['kind'], text: string): void => gap('results', kind, text);
  const commits = once(() =>
    reading('commits', () => {
      const path = `commits?sha=${encodeURIComponent(repo.defaultBranch)}${after}`;
      if (since !== null)
        gap('commits', 'setting', `${new Date(since).toISOString().slice(0, 10)} より後だけ`);
      return all('commits', path, {
        id: 'sha',
        shape: (row): MainCommitData => ({
          ...commitOf(row),
          parents: names(row['parents'], 'sha'),
        }),
      });
    }),
  );

  const comments = (
    kind: CommentData['kind'],
    from: string,
    url: string,
    what: string,
  ): Promise<CommentData[]> => {
    const path = `${from}?sort=created&direction=desc`;
    return all('comments', path, {
      id: 'id',
      at: 'created_at',
      what,
      changed: added(path),
      shape: (row) => ({
        id: num(row, 'id'),
        number: Number(str(row, url).split('/').at(-1)),
        kind,
        author: accountOf(row['user']),
        createdAt: time(row, 'created_at') ?? 0,
      }),
    });
  };

  const outside = <T extends { id: string }>(
    data: 'tickets' | 'incidents',
    shape: (row: Json) => T | null,
    at: (one: T) => number,
  ): (() => Promise<T[]>) =>
    once(() =>
      reading(data, async () => {
        const file = options.files?.[data];
        if (file === undefined) {
          gap(data, 'setting', `設定の files に ${data} を書いていない`);
          return [];
        }
        if (since !== null)
          gap(data, 'setting', `${new Date(since).toISOString().slice(0, 10)} より後だけ`);
        const allOutside = await readOutside(file, shape, (kind, text) => gap(data, kind, text));
        return allOutside
          .filter((one) => at(one) >= (since ?? -Infinity))
          .toSorted((a, b) => at(a) - at(b));
      }),
    );

  return {
    repo,
    pulls,
    runs,
    attempts,
    jobs,
    commitFiles,
    commits,
    // PR も混ざって返るので、除く
    issues: simple(
      'issues',
      'issues?state=all&sort=created&direction=desc',
      {
        id: 'number',
        at: 'created_at',
        what: 'PR と合わせて、',
        changed: updated('issues?state=all'),
      },
      (row): IssueData[] =>
        row['pull_request'] === undefined
          ? [
              {
                number: num(row, 'number'),
                title: str(row, 'title'),
                author: accountOf(row['user']),
                association: str(row, 'author_association'),
                state: str(row, 'state') === 'open' ? 'open' : 'closed',
                stateReason: str(row, 'state_reason') || null,
                labels: names(row['labels'], 'name'),
                milestone: milestoneOf(row),
                assignees: names(row['assignees'], 'login'),
                comments: num(row, 'comments'),
                createdAt: time(row, 'created_at') ?? 0,
                updatedAt: time(row, 'updated_at') ?? 0,
                closedAt: time(row, 'closed_at'),
              },
            ]
          : [],
    ),
    milestones: simple(
      'milestones',
      'milestones?state=all',
      { id: 'number' },
      (row): MilestoneData[] => [
        {
          number: num(row, 'number'),
          title: str(row, 'title'),
          state: str(row, 'state') === 'open' ? 'open' : 'closed',
          openIssues: num(row, 'open_issues'),
          closedIssues: num(row, 'closed_issues'),
          createdAt: time(row, 'created_at') ?? 0,
          dueAt: time(row, 'due_on'),
          closedAt: time(row, 'closed_at'),
        },
      ],
    ),
    labels: simple('labels', 'labels', { id: 'name' }, (row): LabelData[] => [
      { name: str(row, 'name'), description: str(row, 'description') },
    ]),
    events: simple(
      'events',
      'issues/events',
      { id: 'id', at: 'created_at', changed: added('issues/events') },
      (row): EventData[] => [
        {
          id: num(row, 'id'),
          number: num(rec(row['issue']), 'number'),
          event: str(row, 'event'),
          actor: maybeAccount(row['actor']),
          at: time(row, 'created_at') ?? 0,
          label: str(rec(row['label']), 'name') || null,
          milestone: str(rec(row['milestone']), 'title') || null,
          commit: str(row, 'commit_id') || null,
        },
      ],
    ),
    comments: once(() =>
      reading('comments', async () => [
        ...(await comments('conversation', 'issues/comments', 'issue_url', '会話は、')),
        ...(await comments('review', 'pulls/comments', 'pull_request_url', '行へのコメントは、')),
      ]),
    ),
    reviews: once(async () => {
      const listed = await pulls();
      return reading('reviews', async () => {
        const got = await pool(listed, 8, (pr) => {
          const [file, key] = reviewsOf(pr);
          return cached(file, key, async () => {
            const rows = await all('reviews', `pulls/${pr.number}/reviews`, {
              id: 'id',
              shape: raw,
            });
            return rows.flatMap((row): ReviewData[] => {
              const submittedAt = time(row, 'submitted_at');
              // まだ送っていないレビューは、書いている本人にだけ見える
              if (submittedAt === null) return [];
              return [
                {
                  id: num(row, 'id'),
                  number: pr.number,
                  author: accountOf(row['user']),
                  state: str(row, 'state'),
                  sha: str(row, 'commit_id'),
                  submittedAt,
                },
              ];
            });
          });
        });
        return got.flat();
      });
    }),
    releases: once(() =>
      reading('releases', async () => {
        const rows = await all('releases', 'releases', { id: 'id', shape: raw });
        if (since !== null)
          gap('releases', 'setting', `${new Date(since).toISOString().slice(0, 10)} より後だけ`);
        return rows
          .flatMap((row): ReleaseData[] => {
            const publishedAt = time(row, 'published_at');
            if (publishedAt === null || row['draft'] === true || publishedAt < (since ?? 0))
              return [];
            const assets = list(row['assets']);
            return [
              {
                tag: str(row, 'tag_name'),
                name: str(row, 'name'),
                body: str(row, 'body'),
                author: accountOf(row['author']),
                prerelease: row['prerelease'] === true,
                createdAt: time(row, 'created_at') ?? publishedAt,
                publishedAt,
                downloads:
                  assets.length === 0 ? null : sum(assets.map((a) => num(a, 'download_count'))),
              },
            ];
          })
          .toSorted((a, b) => a.publishedAt - b.publishedAt);
      }),
    ),
    results: once(() =>
      reading('results', async () => {
        const { results: from = {}, download } = options;
        if (options.results === undefined) note('setting', '設定の results に場所を書いていない');
        const listing = { id: 'id', key: 'artifacts', at: 'created_at', shape: raw };
        // 名前が 1 つに決まっていれば、GitHub に絞ってもらう。ほかの成果物が何万個もあることがある
        const name =
          typeof from.artifacts === 'string' ? `?name=${encodeURIComponent(from.artifacts)}` : '';
        const [stored, local] = [
          from.artifacts === undefined
            ? []
            : await artifacts(
                await all('results', `actions/artifacts${name}`, listing),
                from.artifacts,
                {
                  cache,
                  gap: note,
                  download: (id) => {
                    if (download === undefined) throw new Error('成果物を読む手段が無い');
                    return download(`${base}/actions/artifacts/${id}/zip`);
                  },
                },
              ),
          from.folder === undefined ? [] : await folder(from.folder, commits, note),
        ];
        return [...stored, ...local]
          .filter(({ createdAt }) => createdAt >= (since ?? 0))
          .toSorted((a, b) => a.createdAt - b.createdAt);
      }),
    ),
    deployments: once(() =>
      reading('deployments', async () => {
        const rows = await all('deployments', 'deployments', {
          id: 'id',
          at: 'created_at',
          shape: raw,
        });
        return pool(rows, 8, async (row): Promise<DeploymentData> => {
          const id = num(row, 'id');
          const file = join(cache, `deployment-${id}.json`);
          const states = async (): Promise<Json[]> => {
            const path = `deployments/${id}/statuses`;
            const got = await all('deployments', path, { id: 'id', shape: raw });
            return got.filter((state) =>
              ['success', 'failure', 'error'].includes(str(state, 'state')),
            );
          };
          // 結果が決まるまでは控えない。決まった後に付く inactive は、次のデプロイに替わった印で、結果ではない
          const outcome = await cached(file, '1', async () => {
            const [first] = await states();
            if (first === undefined) throw new UnsettledError();
            return { result: str(first, 'state'), finishedAt: time(first, 'created_at') };
          }).catch((error: unknown) => {
            if (error instanceof UnsettledError) return { result: null, finishedAt: null };
            throw error;
          });
          return {
            id,
            environment: str(row, 'environment'),
            sha: str(row, 'sha'),
            ref: str(row, 'ref'),
            author: accountOf(row['creator']),
            createdAt: time(row, 'created_at') ?? 0,
            ...outcome,
          };
        });
      }),
    ),
    tickets: outside('tickets', ticketOf, ({ createdAt }) => createdAt),
    incidents: outside('incidents', incidentOf, ({ startedAt }) => startedAt),
    coverage: () => [...covered.values()],
    finish: lists.finish,
    api: (path) => api(`${base}/${path}`),
  };
}
