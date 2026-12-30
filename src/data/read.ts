/**
 * GitHub からデータを取る。何度呼んでも、同じものを読むのは 1 回だけ。
 * 取れなかったものは coverage() に残す。黙って欠かさない。
 */
import { join } from 'node:path';

import type { Api } from '../github/client.ts';
import { num, rec, str, time } from '../json.ts';
import { once } from '../once.ts';
import { cached } from './cache.ts';
import { openFailures } from './failures.ts';
import { openFiles } from './files.ts';
import {
  type Advisories,
  advisoriesOf,
  type Installed,
  type Latest,
  latestOf,
} from './packages.ts';
import { openPublished } from './published.ts';
import { openPulls } from './pulls.ts';
import { openRuns } from './runs.ts';
import { commitOf, fileOf, maybeAccount, names, accountOf, milestoneOf } from './shapes.ts';
import { type DataOptions, openSource, added, updated } from './source.ts';
import { readTags, type TagData } from './tags.ts';
import type {
  ArtifactData,
  AttemptData,
  CommentData,
  Coverage,
  DeploymentData,
  EventData,
  FailureData,
  FileData,
  FileHistory,
  IncidentData,
  IssueData,
  JobData,
  LabelData,
  LatelyData,
  MainCommitData,
  MilestoneData,
  PullData,
  ReleaseData,
  RepoData,
  ResultData,
  ReviewData,
  RunData,
  TicketData,
  UptimeData,
  WorkflowData,
  TreeFileData,
} from './types.ts';

export type Data = {
  repo: RepoData;
  /** 番号の順 */
  pulls: () => Promise<PullData[]>;
  /** 古い順。file（`ci.yml`）を渡すと、そのワークフローだけ */
  runs: (file?: string) => Promise<RunData[]>;
  /** そのブランチの、新しい方から 300 回。全部を読まずに、いまの状態だけを知りたいとき */
  branchRuns: (branch: string) => Promise<RunData[]>;
  /** ワークフローの一覧。読めなければ空 */
  workflows: () => Promise<WorkflowData[]>;
  /** 何回目かを決めて読む。やり直すと、runs には最後の回しか残らない。1 つにつき 1 度 API を呼ぶ */
  attempts: (wanted: readonly { id: number; attempt: number }[]) => Promise<AttemptData[]>;
  /** 回ごとの、attempt 回目のジョブ。1 つにつき 1 度 API を呼ぶ。順番は入力と同じ */
  jobs: (
    runs: readonly { id: number; attempt: number; conclusion: string | null }[],
  ) => Promise<JobData[][]>;
  /**
   * 落ちた回の、最初に落ちたジョブと、ログから拾って伏せた行。新しい順に 60 回まで。1 回につき 2 度 API を呼ぶ。
   * 伏せ方は完全ではないので、公開の場所には出さない
   */
  failures: (file?: string) => Promise<FailureData[]>;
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
  /** 名前の順。書き出すデータには入らない */
  tags: () => Promise<TagData[]>;
  deployments: () => Promise<DeploymentData[]>;
  /** 環境ごとの、いちばん新しい数回のデプロイ。読む権限が無ければ空 */
  lately: () => Promise<LatelyData[]>;
  /** テスト結果とカバレッジ。古い順。設定に場所を書いていなければ空 */
  results: () => Promise<ResultData[]>;
  /** GitHub の外の課題。設定に場所を書いていなければ空 */
  tickets: () => Promise<TicketData[]>;
  /** GitHub の外の障害。古い順。設定に場所を書いていなければ空 */
  incidents: () => Promise<IncidentData[]>;
  /** 既定ブランチにある、全部のファイル。クローンがあれば、そのチェックアウトしている版 */
  files: () => Promise<TreeFileData[]>;
  /** ファイルごとの変更と、前の版。全部の履歴があるクローンが無ければ null */
  fileHistory: () => Promise<FileHistory | null>;
  /** files の blob の中身。順番は入力と同じ */
  contents: (blobs: readonly string[]) => Promise<string[]>;
  /** パッケージの新しい版。順番は入力と同じで、聞けなかったものは null。聞く手段が無ければ、全体が null */
  latest: (all: readonly Installed[]) => Promise<(Latest | null)[] | null>;
  /** 公開されている弱点。聞く手段が無ければ null */
  advisories: (all: readonly Installed[]) => Promise<Advisories | null>;
  /** 古い順 */
  artifacts: () => Promise<ArtifactData[]>;
  /** サイトの稼働確認の記録。古い順。設定に場所を書いていなければ空 */
  uptime: () => Promise<UptimeData[]>;
  /** ここまでに読んだものの、数と、取れなかったもの */
  coverage: () => Coverage[];
  /** 上限に当たらずに読み終えたら呼ぶ。続きのために残した一覧を消す */
  finish: () => Promise<void>;
  /** GitHub の REST を読む。道は `repos/<owner>/<name>/` から後ろ */
  api: (path: string) => Promise<unknown>;
};

export async function openData(api: Api, options: DataOptions): Promise<Data> {
  const source = openSource(api, options);
  const { base, gap, narrowed, reading, pages, all, simple, each } = source;
  const about = rec(await api(base));
  const { since, cache } = options;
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
  const commits = once(() =>
    reading('commits', () => {
      const path = `commits?sha=${encodeURIComponent(repo.defaultBranch)}${after}`;
      narrowed('commits');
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

  const ran = openRuns(source);
  return {
    repo,
    ...openPulls(source),
    ...ran,
    ...openFailures(source, ran),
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
    ...openPublished(source, commits),
    ...openFiles(source, repo.defaultBranch),
    latest: (wanted) =>
      options.ask === undefined ? Promise.resolve(null) : latestOf(options.ask, wanted),
    advisories: (wanted) =>
      options.ask === undefined ? Promise.resolve(null) : advisoriesOf(options.ask, wanted, cache),
    coverage: source.coverage,
    finish: source.finish,
    tags: once(() => readTags(options.repo, (path) => api(`${base}/${path}`), options.graph)),
    api: (path) => api(`${base}/${path}`),
  };
}
