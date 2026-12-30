/** 問い合わせ。表のどの行を、どう分けて、何を数えるか。設定ファイルとブラウザに残すので、名前と意味は変えず、足すだけにする。 */
import type { Value } from './table.ts';

/** over と under はその値を含まず、least と most は含む。has と lacks は、文字を含むか。empty と filled は、値が空か */
export const COMPARES = [
  'eq',
  'not',
  'over',
  'under',
  'least',
  'most',
  'has',
  'lacks',
  'in',
  'empty',
  'filled',
] as const;
type Compare = (typeof COMPARES)[number];
/** in の value は値の一覧。empty と filled には value が要らない */
export type Filter =
  | { column: string; is: Exclude<Compare, 'in' | 'empty' | 'filled'>; value: Value }
  | { column: string; is: 'in'; value: readonly Value[] }
  | { column: string; is: 'empty' | 'filled'; value?: null };

export const HOWS = [
  'count',
  'share',
  'sum',
  'mean',
  'median',
  'p75',
  'p90',
  'min',
  'max',
  'distinct',
] as const;
export type How = (typeof HOWS)[number];
/** count のほかは列が要る。share は、はい・いいえの列で「はい」の割合。distinct は、違う値がいくつあるか */
export type Measure = { how: How; column?: string; title?: string };

/** 時刻の列の刻み。weekday と clock は、曜日ごと、何時かごとに重ねる */
export const EVERIES = ['hour', 'day', 'week', 'month', 'weekday', 'clock'] as const;
export type Every = (typeof EVERIES)[number];
/** 計算の項目。formula の書き方は src/bi/formula.ts */
export type Field = { id: string; title: string; formula: string; unit?: string };
/** もう 1 つの表の、right の値が left と同じ行をつなぐ。つないだ列の id は「表の id.列の id」 */
export type Join = { table: string; left: string; right: string };
/** part は全部に占める割合、running は累計、moving は 3 つ分の平均、change は 1 つ前との差 */
export const AFTERS = ['part', 'running', 'moving', 'change'] as const;
export type After = (typeof AFTERS)[number];
/** 分けた組の並べ方。時刻と数の区切りは、省くと小さい順。ほかは大きい順 */
export const ORDERS = ['big', 'small', 'name'] as const;
type Order = (typeof ORDERS)[number];

export type Query = {
  table: string;
  measure: Measure;
  /** 2 つ目からの数える項目。系列になる。split とは一緒に使わない */
  more?: readonly Measure[];
  /** 分ける列。省くと、全部で 1 つの数になる */
  by?: string;
  /** by が時刻のときの刻み。省くと期間の長さから決める */
  every?: Every;
  /** by が数のときの区切りの幅。省くと値の広がりから決める */
  step?: number;
  /** 系列に分ける列 */
  split?: string;
  filters?: readonly Filter[];
  fields?: readonly Field[];
  join?: Join;
  order?: Order;
  /** 組の数の上限。あふれた分は「そのほか」にまとめる */
  limit?: number;
  after?: After;
  /** その前の期間の系列も足す */
  compare?: true;
  /** ページの期間で絞る時刻の列。省くと表の time、null なら期間で絞らない */
  time?: string | null;
};
