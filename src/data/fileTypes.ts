/** ファイルと、ビルドした成果物の形。GitHub から取るほかのものは types.ts */

/** 既定ブランチにある 1 つのファイル */
export type TreeFileData = {
  path: string;
  bytes: number;
  /** 文字でないもの（画像など）か、クローンが無くて数えられなければ null */
  lines: number | null;
  /** 中身の名前。同じなら、中身も同じ */
  blob: string;
};
/** 既定ブランチに入った変更 1 つの中の、1 つのファイル */
export type FileChangeData = {
  at: number;
  /** 後から名前が変わっていれば、いまの名前 */
  path: string;
  /** 文字でなければ null */
  additions: number | null;
  deletions: number | null;
};
/** 手元のクローンの履歴 */
export type FileHistory = {
  /** 新しい順 */
  changes: FileChangeData[];
  /** 見る範囲の、最初の変更の時刻。無ければ null */
  since: number | null;
  /** それぞれの時刻に、既定ブランチにあったファイル。順番は入力と同じ */
  treesAt: (times: readonly number[]) => Promise<TreeFileData[][]>;
};
/** CI が残した成果物の大きさ。GitHub が縮めた後のもので、中身は読まない */
export type ArtifactData = {
  id: number;
  name: string;
  bytes: number;
  run: number | null;
  sha: string | null;
  branch: string | null;
  fork: boolean;
  createdAt: number;
};
