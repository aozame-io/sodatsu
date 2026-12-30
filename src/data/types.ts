/**
 * GitHub から取ったデータの形。事実だけを入れ、分け方や良し悪しは入れない（それは src/github/ と src/plugins/）。
 * 時刻の名前は At で終わり、1970 年からのミリ秒で持つ。書き出すファイルでは ISO 8601 になる。
 */
import type { AiWork } from './aiWork.ts';

export type * from './fileTypes.ts';

/** GitHub のアカウント。AI が人のアカウントで動いていれば、人になる */
export type Account = { login: string; bot: boolean };

export type RepoData = {
  name: string;
  defaultBranch: string;
  private: boolean;
  owner: string;
  createdAt: number;
  stars: number;
  forks: number;
  /** Issue の機能を使う設定か */
  issues: boolean;
};

export type CommitData = {
  sha: string;
  /** アカウントに結びつかないコミットは null */
  author: Account | null;
  authorName: string;
  authoredAt: number | null;
  committedAt: number | null;
  /** 親が 2 つ以上ある。既定ブランチを取りこんだものなど */
  merge: boolean;
  message: string;
};

/** 既定ブランチのコミット。parents の 1 つ目を辿ると、既定ブランチに入った順になる */
export type MainCommitData = CommitData & { parents: string[] };
export type FileData = {
  name: string;
  /** added・modified・removed・renamed など */
  status: string;
  additions: number;
  deletions: number;
};

export type PullData = {
  number: number;
  title: string;
  body: string;
  author: Account;
  /** リポジトリとの関係。OWNER・MEMBER・CONTRIBUTOR・NONE など */
  association: string;
  state: 'open' | 'closed' | 'merged';
  draft: boolean;
  labels: string[];
  milestone: number | null;
  assignees: string[];
  /** いまレビューを頼んでいる人とチーム */
  requestedReviewers: string[];
  requestedTeams: string[];
  headBranch: string;
  /** 出した側のリポジトリ（`owner/name`）。フォークが消えていれば null */
  headRepo: string | null;
  headSha: string;
  /** フォークから出した。フォークが消えていれば null */
  fork: boolean | null;
  /** 入れる先のブランチ。ほかの PR の上に積んでいれば、その PR のブランチ */
  baseBranch: string;
  autoMerge: boolean;
  createdAt: number;
  updatedAt: number;
  closedAt: number | null;
  mergedAt: number | null;
  mergeSha: string;
  mergedBy: Account | null;
  /** 開いているものだけ。clean・blocked・dirty（衝突）・behind・unstable など。GitHub が計算中なら unknown */
  mergeable: string | null;
  /** GitHub が言う合計。commits と files は、多すぎると途中で切れる */
  commitCount: number;
  fileCount: number;
  additions: number;
  deletions: number;
  /** 古い順。250 個まで */
  commits: CommitData[];
  /** 3,000 個まで */
  files: FileData[];
  /** AI の作業の記録（AI-Work の行）。無ければ空 */
  aiWork: (AiWork & { sha: string | null })[];
};

export type RunData = {
  id: number;
  workflow: string;
  /** ワークフローのファイル。`.github/workflows/ci.yml` */
  file: string;
  /** push・pull_request・merge_group・schedule など */
  event: string;
  /** 何回目か。やり直すと増え、conclusion と endedAt は最後の回のものになる */
  attempt: number;
  sha: string;
  branch: string;
  /** そのブランチがあるリポジトリ（`owner/name`）。フォークが消えていれば null */
  headRepo: string | null;
  /** success・failure・cancelled・timed_out・action_required など。終わっていなければ null */
  conclusion: string | null;
  createdAt: number;
  /** 最後の回が始まった時刻 */
  startedAt: number;
  /** 終わっていないか、終わった時刻が分からなければ null */
  endedAt: number | null;
};
/** やり直す前の回 */
export type AttemptData = {
  run: number;
  attempt: number;
  conclusion: string | null;
  startedAt: number;
  endedAt: number | null;
};

export type JobData = {
  name: string;
  /** 始められるようになった時刻。needs で待った分は入らない */
  queued: number;
  start: number;
  end: number;
  conclusion: string;
  /** 落ちた手順の名前。落ちていなければ null */
  failedStep: string | null;
  /** runs-on に書いたもの。ランナーの種類が分かる */
  runner: string[];
};

export type IssueData = {
  number: number;
  title: string;
  author: Account;
  association: string;
  state: 'open' | 'closed';
  /** completed・not_planned・duplicate・reopened。無ければ null */
  stateReason: string | null;
  labels: string[];
  milestone: number | null;
  assignees: string[];
  comments: number;
  createdAt: number;
  updatedAt: number;
  closedAt: number | null;
};
export type MilestoneData = {
  number: number;
  title: string;
  state: 'open' | 'closed';
  openIssues: number;
  closedIssues: number;
  createdAt: number;
  dueAt: number | null;
  closedAt: number | null;
};
export type LabelData = { name: string; description: string };
/** Issue と PR に起きたこと。labeled・reopened・milestoned・ready_for_review・review_requested など */
export type EventData = {
  id: number;
  /** Issue か PR の番号 */
  number: number;
  event: string;
  actor: Account | null;
  at: number;
  label: string | null;
  milestone: string | null;
  /** closed・merged で、閉じたコミット */
  commit: string | null;
};
export type CommentData = {
  id: number;
  /** Issue か PR の番号 */
  number: number;
  /** 会話か、行へのレビューか */
  kind: 'conversation' | 'review';
  author: Account;
  createdAt: number;
};
export type ReviewData = {
  id: number;
  /** PR の番号 */
  number: number;
  author: Account;
  /** APPROVED・CHANGES_REQUESTED・COMMENTED・DISMISSED */
  state: string;
  sha: string;
  submittedAt: number;
};
export type ReleaseData = {
  tag: string;
  name: string;
  body: string;
  author: Account;
  prerelease: boolean;
  createdAt: number;
  publishedAt: number;
  /** 付けたファイルの、ダウンロードの合計。ファイルが無ければ null */
  downloads: number | null;
};
export type DeploymentData = {
  id: number;
  environment: string;
  sha: string;
  ref: string;
  author: Account;
  createdAt: number;
  /** success・failure・error。まだ決まっていなければ null */
  result: string | null;
  finishedAt: number | null;
};

export type TestData = {
  /** クラスか、ファイル。道具によって違う */
  suite: string;
  name: string;
  /** flaky は、同じ回の中で、落ちてからやり直して通ったもの */
  status: 'passed' | 'failed' | 'skipped' | 'flaky';
  seconds: number | null;
};
export type Ratio = { covered: number; total: number };
export type CoverageData = { lines: Ratio; branches: Ratio | null };
/** CI が残したファイルから読んだ、1 回分のテスト結果とカバレッジ */
export type ResultData = {
  /** 成果物の名前。フォルダから読んだものは空 */
  source: string;
  /** GitHub の成果物なら、CI の実行の id */
  run: number | null;
  sha: string | null;
  branch: string | null;
  /** フォークから走ったか。フォークのブランチは、既定ブランチと同じ名前のことがある */
  fork: boolean;
  /** 成果物ができた時刻。フォルダから読んだものは、名前の時刻か、コミットの時刻 */
  createdAt: number;
  /** テスト結果のファイルが無ければ null */
  tests: TestData[] | null;
  coverage: CoverageData | null;
};

/** GitHub の外の課題。題名と人の名前は、ファイルにあっても読まない */
export type TicketData = {
  id: string;
  createdAt: number;
  /** 手を付けた時刻。分からなければ null */
  startedAt: number | null;
  closedAt: number | null;
  /** やらないと決めて閉じた */
  canceled: boolean;
  labels: string[];
  points: number | null;
  /** 状態の名前と、そこへ移った時刻。古い順 */
  states: { name: string; at: number }[];
};
/** GitHub の外の障害 */
export type IncidentData = {
  id: string;
  startedAt: number;
  /** 続いていれば null */
  resolvedAt: number | null;
  /** 直した PR の番号。書いていなければ null */
  fixedBy: number[] | null;
};

/** データの種類。書き出すファイルの名前にもなる */
export const DATASETS = {
  pulls: 'PR',
  runs: 'CI の実行',
  attempts: 'やり直す前の CI',
  jobs: 'CI のジョブ',
  commits: '既定ブランチのコミット',
  commitFiles: 'コミットごとのファイル',
  issues: 'Issue',
  milestones: 'マイルストーン',
  labels: 'ラベル',
  events: 'Issue と PR に起きたこと',
  comments: 'コメント',
  reviews: 'レビュー',
  releases: 'リリース',
  deployments: 'デプロイ',
  results: 'テスト結果とカバレッジ',
  files: 'ファイル',
  artifacts: 'CI の成果物の大きさ',
  tickets: '課題',
  incidents: '障害',
} as const;
export type Dataset = keyof typeof DATASETS;

/** 取れなかった訳。setting は設定で絞ったもの、limit は上限、failed は読めなかったもの */
export type Gap = { kind: 'setting' | 'limit' | 'failed'; text: string };
export type Coverage = {
  data: Dataset;
  /** 取れた数。1 つも読めていなければ null */
  count: number | null;
  /** 空なら、全部取れている */
  gaps: Gap[];
};
