/** 数のまとめ方。プラグインからも使える。 */

/** p 分位（0〜1）。間は直線でつなぐ。空なら null */
export function quantile(values: readonly number[], p: number): number | null {
  const sorted = values.toSorted((a, b) => a - b);
  const index = (sorted.length - 1) * p;
  const low = sorted[Math.floor(index)];
  const high = sorted[Math.ceil(index)];
  if (low === undefined || high === undefined) return null;
  return low + (high - low) * (index - Math.floor(index));
}

export const median = (values: readonly number[]): number | null => quantile(values, 0.5);
export const sum = (values: readonly number[]): number => values.reduce((s, x) => s + x, 0);
export const round1 = (value: number | null): number | null =>
  value === null ? null : Math.round(value * 10) / 10;
/** 時間の長さ。1 時間より短ければ、分に直しても崩れないように細かく残す */
export const roundHours = (value: number | null): number | null =>
  value !== null && Math.abs(value) < 1 ? Math.round(value * 1000) / 1000 : round1(value);
/** 割合（%、小数 1 桁）。分母が 0 なら null */
export const percent = (part: number, whole: number): number | null =>
  whole === 0 ? null : round1((part / whole) * 100);
/** null を除いて、数だけにする */
export const numbers = (values: readonly (number | null)[]): number[] =>
  values.filter((value) => value !== null);
