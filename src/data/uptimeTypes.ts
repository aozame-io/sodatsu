/** サイトの稼働確認のデータの形。決まりは types.ts と同じ */

/** 決めた URL を 1 回確かめた結果 */
export type UptimeData = {
  /** サイトと時刻 */
  id: string;
  /** 設定に書いた名前。URL は入らない */
  site: string;
  at: number;
  ok: boolean;
  /** HTTP の番号。つながらなければ null */
  status: number | null;
  /** 答えが返るまでのミリ秒 */
  ms: number | null;
  /** 落ちた訳 */
  reason: string | null;
};
