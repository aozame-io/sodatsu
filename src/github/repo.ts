/** プラグインに渡すリポジトリ。何を読んでも、GitHub を呼ぶのは 1 回だけ。 */
import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { type Json, num, rec, str, time } from '../json.ts';
import { type Category, categoryNames, categoryOf, defaultCategories } from '../rules.ts';
import { minutes } from '../time.ts';
import { type Api, pages, pool } from './client.ts';
import { readCommitFiles } from './commits.ts';
import { type FirstTry, type Job, readFirstTry, readJobs } from './jobs.ts';
import { type Pull, readPulls } from './pulls.ts';

export type Run = {
  id: number;
  /** ワークフローの名前 */
  workflow: string;
  /** 何回目か。やり直すと増え、end だけが新しくなる */
  attempt: number;
  sha: string;
  branch: string;
  start: number;
  end: number;
  conclusion: string;
};
/** 既定ブランチが赤かった区間。落ちた回の終わりから、次に通った回の終わりまで。続いていれば null */
export type Red = { from: number; minutes: number | null };
export type Issue = { number: number; created: number; outside: boolean };
export type Size = { category: string; files: number; lines: number };
/** PR の CI と、マージした後の既定ブランチの CI。走っていなければ null */
export type Checks = { fails: number | null; brokeMain: boolean | null };

/** リポジトリごとの設定 */
export type RepoOptions = {
  /** `owner/name` */
  repo: string;
  /** 検査のワークフローのファイル名（`ci.yml`）。省くと、全部のワークフローを数える */
  ci?: string;
  /** 人がマージすると決めている PR のラベル。省くと、マージしたのがボットかどうかで分ける */
  humanMergeLabel?: string;
  /** 手元のクローン。渡すと、チェックアウトしている版の行数を数える */
  clone?: string;
  /** ダウンロード数を足す npm のパッケージ */
  npm?: string;
  categories?: readonly Category[];
  /** Issue でないものが頼みごとのとき。pattern の 1 つ目の括弧が id、startedAt が id ごとの始まり（ISO 8601） */
  requests?: { pattern: RegExp; startedAt: Readonly<Record<string, string>> };
};

export type Repo = {
  name: string;
  branch: string;
  private: boolean;
  created: number;
  stars: number;
  forks: number;
  options: RepoOptions;
  categories: readonly Category[];
  pulls(): Promise<Pull[]>;
  /** PR の番号ごとの、CI の結果。CI の回の結び方は pullOf */
  checks(): Promise<Map<number, Checks>>;
  /** 既定ブランチの CI。古い順 */
  mainRuns(): Promise<Run[]>;
  /** PR の CI。古い順 */
  pullRuns(): Promise<Run[]>;
  red(): Promise<Red[]>;
  /** 回ごとのジョブ。1 回につき 1 度 API を呼ぶので、要る回だけを渡す。順番は入力と同じ */
  jobs(runs: readonly Run[]): Promise<Job[][]>;
  /** PR の番号ごとの CI。古い順。どの PR の回か決まらないものは入らない */
  runsByPull(): Promise<Map<number, Run[]>>;
  /** 回ごとの、やり直す前の結果。1 回につき 1〜2 度 API を呼ぶ。順番は入力と同じ */
  firstTries(runs: readonly Run[]): Promise<FirstTry[]>;
  /** コミットごとの、変えたファイルの名前。1 つにつき 1 度 API を呼ぶ。順番は入力と同じ */
  commitFiles(shas: readonly string[]): Promise<string[][]>;
  /** リリースを出した時刻。古い順 */
  releases(): Promise<number[]>;
  issues(): Promise<Issue[]>;
  /** PR の番号ごとの、会話とレビューのコメントの数 */
  comments(): Promise<Map<number, number>>;
  /** 既定ブランチのコミットの文 */
  commits(): Promise<string[]>;
  /** クローンが無ければ空 */
  size(): Promise<Size[]>;
  /** GitHub の REST を読む。道は `repos/<owner>/<name>/` から後ろ */
  api(path: string): Promise<unknown>;
  /** 読むときに付いた注意（上限で切れた、など） */
  notes: string[];
};

export type ReadOptions = { since: number | null; maxPulls: number; cache: string };

type Result = Pick<Run, 'sha' | 'conclusion'>;
type PullRun = Pick<Run, 'sha' | 'branch' | 'start' | 'conclusion'>;
const decided = (run: Result): boolean => run.conclusion === 'failure' || run.conclusion === 'success';

export function redSpans(mainRuns: readonly Pick<Run, 'start' | 'end' | 'conclusion'>[]): Red[] {
  const out: Red[] = [];
  let from: number | null = null;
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

/**
 * CI の回を PR に結ぶ。まずコミットの sha で探す。積んだ PR や、ほかの PR を取りこんだ PR には同じコミットが
 * 入っているので、走ったときに開いていたもの、それでも決まらなければブランチが同じものに絞る。
 */
export function pullOf(run: PullRun, candidates: readonly Pull[]): Pull | undefined {
  const sameBranch = (pr: Pull): boolean => pr.branch === run.branch;
  const open = candidates.filter(
    (pr) => pr.created <= run.start && run.start <= (pr.closed ?? Infinity),
  );
  // 閉じた直後に始まった回など。ブランチも違えば、読んでいない別の PR の回とみなす
  if (open.length === 0) return candidates.find(sameBranch);
  return open.find(sameBranch) ?? open[0];
}

export function runsByPullOf<R extends PullRun>(
  pulls: readonly Pull[],
  pullRuns: readonly R[],
): Map<number, R[]> {
  const having = new Map<string, Pull[]>();
  for (const pr of pulls)
    for (const sha of pr.shas) having.set(sha, [...(having.get(sha) ?? []), pr]);
  const out = new Map<number, R[]>();
  for (const run of pullRuns) {
    const pr = pullOf(run, having.get(run.sha) ?? []);
    if (pr !== undefined) out.set(pr.number, [...(out.get(pr.number) ?? []), run]);
  }
  return out;
}

export function checksOf(
  pulls: readonly Pull[],
  mainRuns: readonly Result[],
  pullRuns: readonly PullRun[],
): Map<number, Checks> {
  const out = new Map<number, Checks>(
    pulls.map((pr) => [pr.number, { fails: null, brokeMain: null }]),
  );
  for (const [number, runs] of runsByPullOf(pulls, pullRuns.filter(decided))) {
    const row = out.get(number);
    if (row !== undefined) row.fails = runs.filter((run) => run.conclusion === 'failure').length;
  }
  const ran = mainRuns.filter(decided);
  const failed = new Set(ran.filter((run) => run.conclusion === 'failure').map((run) => run.sha));
  const judged = new Set(ran.map((run) => run.sha));
  for (const pr of pulls) {
    const row = out.get(pr.number);
    if (row !== undefined && pr.merged !== null && judged.has(pr.mergeSha))
      row.brokeMain = failed.has(pr.mergeSha);
  }
  return out;
}

async function sizeOf(clone: string, categories: readonly Category[]): Promise<Size[]> {
  const size = new Map(categoryNames(categories).map((c) => [c, { files: 0, lines: 0 }]));
  const args = ['-C', clone, 'grep', '-I', '-c', '', 'HEAD', '--', '.'];
  const { stdout } = await promisify(execFile)('git', args, { maxBuffer: 256 * 1024 * 1024 });
  for (const line of stdout.split('\n')) {
    const found = /^HEAD:(.*):(\d+)$/.exec(line);
    const row = size.get(categoryOf(found?.[1] ?? '', categories));
    if (found === null || row === undefined) continue;
    row.files += 1;
    row.lines += Number(found[2]);
  }
  return [...size].map(([category, row]) => ({ category, ...row }));
}

const once = <T>(work: () => Promise<T>): (() => Promise<T>) => {
  let got: Promise<T> | undefined;
  return () => (got ??= work());
};

export async function openRepo(api: Api, options: RepoOptions, read: ReadOptions): Promise<Repo> {
  const base = `repos/${options.repo}`;
  const about = rec(await api(base));
  const branch = str(about, 'default_branch');
  const owner = str(rec(about['owner']), 'login');
  const categories = options.categories ?? defaultCategories;
  const notes: string[] = [];
  const since = read.since === null ? null : new Date(read.since).toISOString();

  const runs = async (event: 'push' | 'pull_request'): Promise<Run[]> => {
    const from = options.ci === undefined ? 'actions/runs' : `actions/workflows/${options.ci}/runs`;
    const only = event === 'push' ? `&branch=${encodeURIComponent(branch)}` : '';
    const after = since === null ? '' : `&created=${encodeURIComponent(`>=${since.slice(0, 10)}`)}`;
    const path = `${base}/${from}?event=${event}${only}${after}`;
    const rows = await pages(api, path, 10, 'workflow_runs');
    if (rows.length >= 1000)
      notes.push(
        `${event === 'push' ? branch : 'PR'} の CI は、GitHub の上限で新しい方から 1,000 回分だけ。`,
      );
    return rows
      .map((run) => ({
        id: num(run, 'id'),
        workflow: str(run, 'name'),
        attempt: num(run, 'run_attempt'),
        sha: str(run, 'head_sha'),
        branch: str(run, 'head_branch'),
        start: time(run, 'created_at') ?? 0,
        end: time(run, 'updated_at') ?? 0,
        conclusion: str(run, 'conclusion') || 'in_progress',
      }))
      .toSorted((a, b) => a.start - b.start);
  };
  const query = since === null ? '' : `&since=${since}`;

  const cache = join(read.cache, options.repo.replace('/', '__'));
  const jobsOf = new Map<number, Promise<Job[]>>();
  const firstOf = new Map<number, Promise<FirstTry>>();
  const filesOf = new Map<string, Promise<string[]>>();

  const pulls = once(async () => {
    const got = await readPulls(api, base, {
      humanMergeLabel: options.humanMergeLabel,
      categories,
      since: read.since,
      max: read.maxPulls,
      cache,
    });
    if (got.cut) notes.push(`PR は、新しい方から ${read.maxPulls} 本だけ。`);
    return got.pulls;
  });
  const mainRuns = once(() => runs('push'));
  const pullRuns = once(() => runs('pull_request'));
  // Issue の一覧には PR も混ざっている
  const issueRows = once(() => pages(api, `${base}/issues?state=all${query}`, 100));
  const isPull = (row: Json): boolean => row['pull_request'] !== undefined;

  const jobs = (run: Run): Promise<Job[]> => {
    const got = jobsOf.get(run.id) ?? readJobs(api, base, cache, run);
    jobsOf.set(run.id, got);
    return got;
  };
  const firstTry = (run: Run): Promise<FirstTry> => {
    const got =
      firstOf.get(run.id) ??
      (run.attempt > 1
        ? readFirstTry(api, base, cache, run.id)
        : jobs(run).then((own) => ({ conclusion: run.conclusion, end: run.end, jobs: own })));
    firstOf.set(run.id, got);
    return got;
  };
  const commitFiles = (sha: string): Promise<string[]> => {
    const got = filesOf.get(sha) ?? readCommitFiles(api, base, cache, sha);
    filesOf.set(sha, got);
    return got;
  };

  return {
    name: options.repo,
    branch,
    private: about['private'] !== false,
    created: time(about, 'created_at') ?? 0,
    stars: num(about, 'stargazers_count'),
    forks: num(about, 'forks_count'),
    options,
    categories,
    notes,
    pulls,
    mainRuns,
    pullRuns,
    checks: once(async () => checksOf(await pulls(), await mainRuns(), await pullRuns())),
    red: once(async () => redSpans(await mainRuns())),
    jobs: (list) => pool(list, 8, jobs),
    runsByPull: once(async () => runsByPullOf(await pulls(), await pullRuns())),
    firstTries: (list) => pool(list, 8, firstTry),
    commitFiles: (shas) => pool(shas, 8, commitFiles),
    releases: once(async () => {
      const rows = await pages(api, `${base}/releases`, 10);
      return rows
        .flatMap((row) => {
          const at = time(row, 'published_at');
          return at === null || row['draft'] === true || at < (read.since ?? 0) ? [] : [at];
        })
        .toSorted((a, b) => a - b);
    }),
    issues: once(async () =>
      (await issueRows())
        .filter((row) => !isPull(row))
        .map((row) => ({
          number: num(row, 'number'),
          created: time(row, 'created_at') ?? 0,
          outside:
            str(rec(row['user']), 'login') !== owner &&
            !['OWNER', 'MEMBER', 'COLLABORATOR'].includes(str(row, 'author_association')),
        })),
    ),
    comments: once(async () => {
      const [rows, reviews] = await Promise.all([
        issueRows(),
        pages(api, `${base}/pulls/comments?sort=created${query}`, 100),
      ]);
      const out = new Map(
        rows.filter(isPull).map((row) => [num(row, 'number'), num(row, 'comments')] as const),
      );
      for (const review of reviews) {
        const number = Number(str(review, 'pull_request_url').split('/').at(-1));
        out.set(number, (out.get(number) ?? 0) + 1);
      }
      return out;
    }),
    commits: once(async () => {
      const path = `${base}/commits?sha=${encodeURIComponent(branch)}${query}`;
      const rows = await pages(api, path, 30);
      if (rows.length >= 3000) notes.push('コミットは、新しい方から 3,000 個だけ。');
      return rows.map((row) => str(rec(row['commit']), 'message'));
    }),
    size: once(async () =>
      options.clone === undefined ? [] : sizeOf(options.clone, categories),
    ),
    api: (path) => api(`${base}/${path}`),
  };
}
