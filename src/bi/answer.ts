/** 問い合わせの答え。グラフと表は、これだけを見て描く。 */
import type { Column, Table, Value } from './table.ts';

export type Group = {
  value: Value;
  label: string;
  /** 時刻と数の区切りの、終わり。この値は入らない */
  to?: number;
  /** 上限からあふれた組をまとめたもの */
  rest?: true;
};
export type Series = {
  label: string;
  values: (number | null)[];
  /** 組ごとの、元の行の番号（answer.from.rows の何行目か）。掘り下げに使う */
  rows: number[][];
  /** 系列で単位が違うとき */
  unit?: string;
  /** その前の期間の系列 */
  before?: true;
  /** split で分けたときの値 */
  value?: Value;
};
export type Answer = {
  unit: string;
  by: Column | null;
  groups: Group[];
  series: Series[];
  /** 絞り込みと期間に合った行の数。分けたあとの上限には関係しない */
  count: number;
  /** 結びつけと計算の項目を足した後の表 */
  from: Table;
  /** 読むときの注意 */
  notes: string[];
};
