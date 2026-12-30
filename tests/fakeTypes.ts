/** にせの GitHub に渡す、リポジトリの形 */
export type FakePull = {
  title: string;
  /** 何時間前に開き、何時間前にマージしたか */
  opened: number;
  merged?: number;
  body?: string;
  draft?: boolean;
  labels?: string[];
  /** ブランチの名前。省くと work。CI の回は work のまま */
  branch?: string;
  /** マージしたアカウントの種類。null は記録が無い。省くと User */
  mergedBy?: 'User' | 'Bot' | null;
  /** 出した人。省くと someone */
  author?: string;
  files?: { filename: string; additions: number; deletions: number }[];
  message?: string;
  /** PR の CI の結果。古い順 */
  ci?: ('success' | 'failure')[];
  main?: 'success' | 'failure';
  /** PR の CI の時間（分）。既定は 6。やり直した回なら rerun */
  minutes?: number;
  rerun?: boolean;
  /** コミットごとの、変えたファイル。null は、既定ブランチを取りこんだもの */
  commits?: (string[] | null)[];
  /** PR の CI を 1 回ずつ書く。書くと ci は使わない */
  tries?: FakeTry[];
  /** 開いている PR の、マージできるか。`dirty`、`blocked` など。省くと分からない */
  mergeable?: string;
  /** 一覧の行に足すもの。`requested_reviewers` など */
  more?: Record<string, unknown>;
};
/** first は、やり直す前の 1 回目の結果。書くと、2 回目の回になる */
export type FakeTry = {
  commit: number;
  conclusion: 'success' | 'failure';
  first?: 'failure' | 'cancelled';
  /** 落ちた手順 */
  step?: string;
  workflow?: string;
  /** かかった分。既定は 6 */
  minutes?: number;
};
export type FakeRepo = {
  private?: boolean;
  pulls?: FakePull[];
  releases?: number[];
  issues?: { number: number; created: number }[];
  /** 既定ブランチのファイル。GitHub の git/trees の行 */
  tree?: object[];
  /** 中身の名前（sha）ごとの、ファイルの中身 */
  blobs?: Record<string, string>;
  /** CI の成果物。新しい順 */
  artifacts?: object[];
  /** ほかの一覧の答えを、そのまま書く。`labels`、`issues/events`、`pulls/1/reviews` など */
  more?: Record<string, object[]>;
  /** 一覧でない答えを、そのまま書く。ページには分けない */
  answers?: Record<string, unknown>;
};
