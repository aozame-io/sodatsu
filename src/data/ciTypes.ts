/** CI のデータの形。決まりは types.ts と同じ */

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

/** 既定ブランチにあるワークフロー */
export type WorkflowData = {
  file: string;
  /** 使われない間に GitHub が止めたか、人が止めた */
  stopped: boolean;
  /** ファイルが、もう既定ブランチに無い */
  gone: boolean;
};

/** 落ちた回の、最初に落ちたジョブと、そのログの要点。やり直して通った回は、1 回目のもの */
export type FailureData = {
  run: number;
  attempt: number;
  workflow: string;
  event: string;
  branch: string;
  /** ジョブが終わった時刻 */
  at: number;
  job: string;
  step: string | null;
  timedOut: boolean;
  /** ログから拾った行。鍵や個人の情報らしいものは伏せてある。ログを読めなければ null */
  lines: string[] | null;
};

export type JobData = {
  id: number;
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
