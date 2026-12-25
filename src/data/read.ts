/**
 * GitHub からデータを取る。何度呼んでも、同じものを読むのは 1 回だけ。
 * 取れなかったものは coverage() に残す。黙って欠かさない。
 */
import { join } from 'node:path';

import { type Api, ApiError, type Download, nextOf, pool, RateLimitError } from '../github/client.ts';
import { type Json, list, num, rec, str, time } from '../json.ts';
import { sum } from '../math.ts';
import { HOUR } from '../time.ts';
import { parseWork } from './aiWork.ts';
import { cached } from './cache.ts';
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
};

export type Data = {
  repo: RepoData;
  /** 番号の順 */
  pulls(): Promise<PullData[]>;
  /** 古い順。file（`ci.yml`）を渡すと、そのワークフローだけ */
  runs(file?: string): Promise<RunData[]>;
  /** 何回目かを決めて読む。やり直すと、runs には最後の回しか残らない。1 つにつき 1 度 API を呼ぶ */
  attempts(wanted: readonly { id: number; attempt: number }[]): Promise<AttemptData[]>;
  /** 回ごとの、attempt 回目のジョブ。1 つにつき 1 度 API を呼ぶ。順番は入力と同じ */
  jobs(runs: readonly { id: number; attempt: number; conclusion: string | null }[]): Promise<JobData[][]>;
  /** 既定ブランチのコミット。新しい順 */
  commits(): Promise<MainCommitData[]>;
  /** コミットごとの、変えたファイル（3,000 個まで）。1 つにつき 1 度 API を呼ぶ。順番は入力と同じ */
  commitFiles(shas: readonly string[]): Promise<FileData[][]>;
  /** PR は入らない */
  issues(): Promise<IssueData[]>;
  milestones(): Promise<MilestoneData[]>;
  labels(): Promise<LabelData[]>;
  events(): Promise<EventData[]>;
  /** Issue と PR の会話と、PR の行へのレビューのコメント。本文は入らない */
  comments(): Promise<CommentData[]>;
  /** PR 1 本につき 1 度 API を呼ぶ */
  reviews(): Promise<ReviewData[]>;
  /** 出したものだけ。古い順 */
  releases(): Promise<ReleaseData[]>;
  deployments(): Promise<DeploymentData[]>;
  /** テスト結果とカバレッジ。古い順。設定に場所を書いていなければ空 */
  results(): Promise<ResultData[]>;
  /** GitHub の外の課題。設定に場所を書いていなければ空 */
  tickets(): Promise<TicketData[]>;
  /** GitHub の外の障害。古い順。設定に場所を書いていなければ空 */
  incidents(): Promise<IncidentData[]>;
  /** ここまでに読んだものの、数と、取れなかったもの */
  coverage(): Coverage[];
  /** GitHub の REST を読む。道は `repos/<owner>/<name>/` から後ろ */
  api(path: string): Promise<unknown>;
};

const PAGE = 100;
/** コメントなどの一覧で、GitHub が返す最後のページ。続きがあっても、無いように答える */
const DEEPEST = 300;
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

/** PR ごとに API を呼んで分かること。閉じた後は変わらない */
type Detail = Pick<
  PullData,
  'mergedBy' | 'mergeable' | 'commitCount' | 'fileCount' | 'additions' | 'deletions' | 'commits' | 'files'
>;

function pullOf(row: Json, detail: Detail): PullData {
  const [head, base] = [rec(row['head']), rec(row['base'])];
  const mergedAt = time(row, 'merged_at');
  const body = str(row, 'body');
  const inCommits = detail.commits.flatMap(({ sha, message }) =>
    parseWork(message).map((work) => ({ ...work, sha })),
  );
  const open = str(row, 'state') === 'open' ? 'open' : 'closed';
  return {
    number: num(row, 'number'),
    title: str(row, 'title'),
    body,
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
    fork: head['repo'] === null ? null : num(rec(head['repo']), 'id') !== num(rec(base['repo']), 'id'),
    baseBranch: str(base, 'ref'),
    autoMerge: typeof row['auto_merge'] === 'object' && row['auto_merge'] !== null,
    createdAt: time(row, 'created_at') ?? 0,
    updatedAt: time(row, 'updated_at') ?? 0,
    closedAt: time(row, 'closed_at'),
    mergedAt,
    mergeSha: str(row, 'merge_commit_sha'),
    ...detail,
    // コミットに書けないツールは、本文に書く。両方にあれば、同じ記録を 2 回数えないようにコミットだけを見る
    aiWork: inCommits.length > 0 ? inCommits : parseWork(body).map((work) => ({ ...work, sha: null })),
  };
}

/** GitHub の用意したランナーで、ジョブ 1 つが動ける長さ。これより長い回は、終わりの時刻を疑う */
const LONGEST = 6 * HOUR;
/** 終わりの時刻を直す回の数の上限。1 回につき 1 度 API を呼ぶので、新しい方から */
const MAX_SETTLED = 300;
/** ジョブが動かないまま終わった回。かかった時間は無い */
const IDLE: ReadonlySet<string | null> = new Set(['skipped', 'action_required', 'startup_failure', 'stale']);
const isUsed = ({ event }: RunData): boolean => event === 'push' || event.startsWith('pull_request');
/** ジョブの控えの形の版 */
const JOBS = '4';

class Unsettled extends Error {}

/** 一覧の読み方 */
type Listing = {
  /** ワークフローの実行のように、配列が包まれているとき */
  key?: string;
  /** 新しい順に並んでいるもの。since より古くなったら、そこで止める */
  at?: string;
  max?: number;
  /** 上限で切れたと書くときの、何が切れたか（`会話は、`） */
  what?: string;
};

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
  const reading = async <T>(data: Dataset, work: () => Promise<T[]>): Promise<T[]> => {
    try {
      const rows = await work();
      add(data, rows.length);
      return rows;
    } catch (error) {
      if (error instanceof RateLimitError) gap(data, 'failed', 'API の回数の上限に当たった');
      else if (error instanceof ApiError && [401, 403, 404, 410].includes(error.status))
        gap(data, 'failed', `読めなかった（HTTP ${error.status}）。トークンの権限が足りないか、使っていない機能`);
      else gap(data, 'failed', '読んでいる途中で落ちた');
      throw error;
    }
  };

  /** 一覧を最後まで読む。読んでいる間に増えて、同じ行が 2 回出ることがあるので、id で 1 つにする */
  const pages = async (path: string, id: string, { key, at, max = maxRows }: Listing = {}) => {
    const rows = new Map<unknown, Json>();
    let total = Infinity;
    let cut = false;
    const [bare = '', query = ''] = path.split('?');
    const asked = `${query === '' ? '' : `${query}&`}per_page=${PAGE}`;
    let next = `${asked}&page=1`;
    for (let page = 1; ; page += 1) {
      let got: unknown;
      try {
        got = await api(`${base}/${bare}?${next}`);
      } catch (error) {
        // 深いページを断られたら、読めた分は残す
        if (page > 1 && error instanceof ApiError && error.status === 422)
          return { rows: [...rows.values()], cut: true, total };
        throw error;
      }
      if (key !== undefined && page === 1) total = num(rec(got), 'total_count') || Infinity;
      const found = list(key === undefined ? got : rec(got)[key]);
      const kept = found.filter(
        (row) => at === undefined || since === null || (time(row, at) ?? Infinity) >= since,
      );
      for (const row of kept) {
        const name = row[id] ?? row;
        if (rows.size < max || rows.has(name)) rows.set(name, row);
        else cut = true;
      }
      const link = nextOf(got);
      next = link ?? `${asked}&page=${page + 1}`;
      const more = link === undefined ? found.length === PAGE : link !== null;
      if (kept.length < found.length) return { rows: [...rows.values()], cut, total: Infinity };
      // 最後のページまで詰まっていたら、その先を隠されている
      if (!more && page === DEEPEST && found.length === PAGE) cut = true;
      if (cut || !more) return { rows: [...rows.values()], cut, total };
      if (rows.size >= max) return { rows: [...rows.values()], cut: true, total };
    }
  };
  const all = async (data: Dataset, path: string, id: string, listing: Listing = {}): Promise<Json[]> => {
    const { rows, cut, total } = await pages(path, id, listing);
    if (since !== null && listing.at !== undefined)
      gap(data, 'setting', `${new Date(since).toISOString().slice(0, 10)} より後だけ`);
    if (cut) gap(data, 'limit', `${listing.what ?? ''}新しい方から ${rows.length.toLocaleString('ja-JP')} 件だけ`);
    else if (total !== Infinity && rows.length < total)
      gap(data, 'limit', `GitHub は ${total} 件と言うが、${rows.length} 件しか返さなかった`);
    return rows;
  };
  const simple = <T>(
    data: Dataset,
    path: string,
    id: string,
    listing: Listing,
    shape: (row: Json) => T[],
  ): (() => Promise<T[]>) =>
    once(() => reading(data, async () => (await all(data, path, id, listing)).flatMap(shape)));

  const readDetail = (row: Json): Promise<Detail> => {
    const number = num(row, 'number');
    // 開き直して、また閉じた PR は読み直す
    const closed = str(row, 'state') === 'closed' ? `4 ${str(row, 'closed_at')}` : null;
    return cached(join(cache, `pull-${number}.json`), closed, async () => {
      const [single, commits, files] = await Promise.all([
        api(`${base}/pulls/${number}`).then(rec),
        // GitHub が返すのは、コミットは 250 個、ファイルは 3,000 個まで
        pages(`pulls/${number}/commits`, 'sha', { max: 250 }),
        pages(`pulls/${number}/files`, 'filename', { max: 3000 }),
      ]);
      return {
        mergedBy: maybeAccount(single['merged_by']),
        mergeable: closed === null ? str(single, 'mergeable_state') || null : null,
        commitCount: num(single, 'commits'),
        fileCount: num(single, 'changed_files'),
        additions: num(single, 'additions'),
        deletions: num(single, 'deletions'),
        commits: commits.rows.map(commitOf),
        files: files.rows.map(fileOf),
      };
    });
  };

  const pulls = once(() =>
    reading('pulls', async () => {
      const path = 'pulls?state=all&sort=created&direction=desc';
      const rows = await all('pulls', path, 'number', { at: 'created_at', max: maxPulls });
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
      if (broken > 0) gap('pulls', 'failed', `${broken} 本は、読んでいる途中で落ちたので入っていない`);
      const short = found.filter((pr) => pr.commits.length < pr.commitCount);
      if (short.length > 0)
        gap('pulls', 'limit', `${short.length} 本は、コミットが 250 個で切れている（GitHub の上限）`);
      const wide = found.filter((pr) => pr.files.length < pr.fileCount);
      if (wide.length > 0)
        gap('pulls', 'limit', `${wide.length} 本は、ファイルが 3,000 個で切れている（GitHub の上限）`);
      return found;
    }),
  );

  const readJobs = async (id: number, attempt: number): Promise<{ rows: JobData[]; cut: boolean }> => {
    const got = await pages(`actions/runs/${id}/attempts/${attempt}/jobs`, 'id', { key: 'jobs' });
    return { rows: got.rows.flatMap(jobOf), cut: got.cut };
  };
  const jobsFile = (id: number, attempt: number): string => join(cache, `jobs-${id}-${attempt}.json`);

  /**
   * 終わりの時刻に使う updated_at は、終わって何か月か経つと GitHub が動かす（ログを消すときなど）。
   * 長すぎる回は、最後のジョブの終わりで直す。直せなければ、分からない（null）とする
   */
  const settled = async (runs: RunData[]): Promise<RunData[]> => {
    const odd = runs.filter(({ startedAt, endedAt }) => endedAt !== null && endedAt - startedAt > LONGEST);
    const ends = new Map<number, number>();
    const worked = odd.filter(({ conclusion }) => !IDLE.has(conclusion)).toReversed();
    // 指標に使う PR と push の回を先に読む。定期の回などは後
    const [used, rest] = [worked.filter(isUsed), worked.filter((run) => !isUsed(run))];
    await pool([...used, ...rest].slice(0, MAX_SETTLED), 8, async ({ id, attempt }) => {
      try {
        const jobs = await cached(jobsFile(id, attempt), JOBS, async () => (await readJobs(id, attempt)).rows);
        if (jobs.length > 0) ends.set(id, Math.max(...jobs.map(({ end }) => end)));
      } catch (error) {
        // 古い回のジョブは、消えていることがある
        if (!(error instanceof ApiError) || ![404, 410].includes(error.status)) throw error;
      }
    });
    const lost = worked.filter(({ id }) => !ends.has(id)).length;
    if (lost > 0) gap('runs', 'limit', `古い ${lost.toLocaleString('ja-JP')} 回は、GitHub の記録で終わりの時刻がずれていて直せなかった（直すのは ${MAX_SETTLED} 回まで）ので、かかった時間に入れていない`);
    const wrong = new Set(odd);
    return runs.map((run) => (wrong.has(run) ? { ...run, endedAt: ends.get(run.id) ?? null } : run));
  };

  // event や branch で絞ると 1,000 件までしか返らないので、絞らずに読む
  const runsOf = new Map<string, Promise<RunData[]>>();
  const runs = (file?: string): Promise<RunData[]> => {
    const from = file === undefined ? 'actions/runs' : `actions/workflows/${file}/runs`;
    const got =
      runsOf.get(from) ??
      reading('runs', async () => {
        const rows = (await all('runs', from, 'id', { key: 'workflow_runs', at: 'created_at' })).map(runOf);
        return settled(rows.toSorted((a, b) => a.createdAt - b.createdAt));
      });
    if (file !== undefined) gap('runs', 'setting', `${file} だけ`);
    runsOf.set(from, got);
    return got;
  };

  /** 1 つにつき 1 度 API を呼ぶもの。同じものは 1 回しか読まない */
  const each = <I, R>(data: Dataset, nameOf: (item: I) => string, read: (item: I) => Promise<R>) => {
    const got = new Map<string, Promise<R>>();
    return (items: readonly I[]): Promise<R[]> =>
      pool(items, 8, (item) => {
        const name = nameOf(item);
        const work =
          got.get(name) ?? reading(data, async () => [await read(item)]).then(([one]) => one as R);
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
    ({ id, attempt }: { id: number; attempt: number; conclusion: string | null }) => `${id}-${attempt}`,
    ({ id, attempt, conclusion }) => {
      const key = conclusion === null || conclusion === 'in_progress' ? null : JOBS;
      return cached(jobsFile(id, attempt), key, async () => {
        const { rows, cut } = await readJobs(id, attempt);
        if (cut) gap('jobs', 'limit', `新しい方から ${rows.length.toLocaleString('ja-JP')} 件だけの回がある`);
        return rows;
      });
    },
  );
  const commitFiles = each(
    'commitFiles',
    (sha: string) => sha,
    async (sha) => {
      const files = await cached(join(cache, `commit-${sha}.json`), '3', async () =>
        (await pages(`commits/${sha}`, 'filename', { key: 'files', max: 3000 })).rows.map(fileOf),
      );
      if (files.length >= 3000)
        gap('commitFiles', 'limit', 'ファイルが 3,000 個で切れているコミットがある（GitHub の上限）');
      return files;
    },
  );

  const after = since === null ? '' : `&since=${new Date(since).toISOString()}`;
  const commits = once(() =>
    reading('commits', async () => {
      const path = `commits?sha=${encodeURIComponent(repo.defaultBranch)}${after}`;
      if (since !== null) gap('commits', 'setting', `${new Date(since).toISOString().slice(0, 10)} より後だけ`);
      return (await all('commits', path, 'sha')).map((row) => ({
        ...commitOf(row),
        parents: names(row['parents'], 'sha'),
      }));
    }),
  );

  const conversation = 'issues/comments?sort=created&direction=desc';
  const inline = 'pulls/comments?sort=created&direction=desc';
  const commentOf =
    (kind: CommentData['kind'], url: string) =>
    (row: Json): CommentData => ({
      id: num(row, 'id'),
      number: Number(str(row, url).split('/').at(-1)),
      kind,
      author: accountOf(row['user']),
      createdAt: time(row, 'created_at') ?? 0,
    });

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
        if (since !== null) gap(data, 'setting', `${new Date(since).toISOString().slice(0, 10)} より後だけ`);
        return (await readOutside(file, shape, (kind, text) => gap(data, kind, text)))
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
      'number',
      { at: 'created_at', what: 'PR と合わせて、' },
      (row): IssueData[] =>
        row['pull_request'] !== undefined
          ? []
          : [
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
            ],
    ),
    milestones: simple('milestones', 'milestones?state=all', 'number', {}, (row): MilestoneData[] => [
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
    ]),
    labels: simple('labels', 'labels', 'name', {}, (row): LabelData[] => [
      { name: str(row, 'name'), description: str(row, 'description') },
    ]),
    events: simple('events', 'issues/events', 'id', { at: 'created_at' }, (row): EventData[] => [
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
    ]),
    comments: once(() =>
      reading('comments', async () => [
        ...(await all('comments', conversation, 'id', { at: 'created_at', what: '会話は、' })).map(
          commentOf('conversation', 'issue_url'),
        ),
        ...(await all('comments', inline, 'id', { at: 'created_at', what: '行へのコメントは、' })).map(
          commentOf('review', 'pull_request_url'),
        ),
      ]),
    ),
    reviews: once(async () => {
      const list = await pulls();
      return reading('reviews', async () => {
        const got = await pool(list, 8, (pr) => {
          // 閉じた後のレビューもあるので、最後に動いた時刻を見る
          const key = pr.state === 'open' ? null : `1 ${pr.updatedAt}`;
          return cached(join(cache, `reviews-${pr.number}.json`), key, async () =>
            (await all('reviews', `pulls/${pr.number}/reviews`, 'id')).flatMap((row): ReviewData[] => {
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
            }),
          );
        });
        return got.flat();
      });
    }),
    releases: once(() =>
      reading('releases', async () => {
        const rows = await all('releases', 'releases', 'id');
        if (since !== null) gap('releases', 'setting', `${new Date(since).toISOString().slice(0, 10)} より後だけ`);
        return rows
          .flatMap((row): ReleaseData[] => {
            const publishedAt = time(row, 'published_at');
            if (publishedAt === null || row['draft'] === true || publishedAt < (since ?? 0)) return [];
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
                downloads: assets.length === 0 ? null : sum(assets.map((a) => num(a, 'download_count'))),
              },
            ];
          })
          .toSorted((a, b) => a.publishedAt - b.publishedAt);
      }),
    ),
    results: once(() =>
      reading('results', async () => {
        const { results: from = {}, download } = options;
        const note = (kind: Gap['kind'], text: string): void => gap('results', kind, text);
        if (options.results === undefined) note('setting', '設定の results に場所を書いていない');
        const listing = { key: 'artifacts', at: 'created_at' };
        // 名前が 1 つに決まっていれば、GitHub に絞ってもらう。ほかの成果物が何万個もあることがある
        const name = typeof from.artifacts === 'string' ? `?name=${encodeURIComponent(from.artifacts)}` : '';
        const [stored, local] = [
          from.artifacts === undefined
            ? []
            : await artifacts(await all('results', `actions/artifacts${name}`, 'id', listing), from.artifacts, {
                cache,
                gap: note,
                download: (id) => {
                  if (download === undefined) throw new Error('成果物を読む手段が無い');
                  return download(`${base}/actions/artifacts/${id}/zip`);
                },
              }),
          from.folder === undefined ? [] : await folder(from.folder, commits, note),
        ];
        return [...stored, ...local]
          .filter(({ createdAt }) => createdAt >= (since ?? 0))
          .toSorted((a, b) => a.createdAt - b.createdAt);
      }),
    ),
    deployments: once(() =>
      reading('deployments', async () => {
        const rows = await all('deployments', 'deployments', 'id', { at: 'created_at' });
        return pool(rows, 8, async (row): Promise<DeploymentData> => {
          const id = num(row, 'id');
          const file = join(cache, `deployment-${id}.json`);
          const states = async (): Promise<Json[]> =>
            (await all('deployments', `deployments/${id}/statuses`, 'id')).filter((state) =>
              ['success', 'failure', 'error'].includes(str(state, 'state')),
            );
          // 結果が決まるまでは控えない。決まった後に付く inactive は、次のデプロイに替わった印で、結果ではない
          const settled = await cached(file, '1', async () => {
            const [first] = await states();
            if (first === undefined) throw new Unsettled();
            return { result: str(first, 'state'), finishedAt: time(first, 'created_at') };
          }).catch((error: unknown) => {
            if (error instanceof Unsettled) return { result: null, finishedAt: null };
            throw error;
          });
          return {
            id,
            environment: str(row, 'environment'),
            sha: str(row, 'sha'),
            ref: str(row, 'ref'),
            author: accountOf(row['creator']),
            createdAt: time(row, 'created_at') ?? 0,
            ...settled,
          };
        });
      }),
    ),
    tickets: outside('tickets', ticketOf, ({ createdAt }) => createdAt),
    incidents: outside('incidents', incidentOf, ({ startedAt }) => startedAt),
    coverage: () => [...covered.values()],
    api: (path) => api(`${base}/${path}`),
  };
}
