/** レポートの期間と、比べる幅。 */
import {
  type Bucket,
  BUCKET_LABEL,
  BUCKET_MS,
  floor,
  short,
  stamp,
  steps,
  WINDOW_LABEL,
  WINDOW_MS,
} from './time.ts';

export type Span = readonly [from: number, to: number];
export type Period = {
  now: number;
  /** UTC からのずれ（時間） */
  tz: number;
  bucket: Bucket;
  /** 直近の幅 */
  last: Span;
  /** その前の、同じ幅 */
  prev: Span;
  /** 「24時間」「7日」「28日」 */
  label: string;
  /** グラフの 1 本の幅。「1時間」「1日」「1週間」 */
  bucketLabel: string;
};

export function periodOf(now: number, tz: number, bucket: Bucket): Period {
  const width = WINDOW_MS[bucket];
  return {
    now,
    tz,
    bucket,
    last: [now - width, now],
    prev: [now - 2 * width, now - width],
    label: WINDOW_LABEL[bucket],
    bucketLabel: BUCKET_LABEL[bucket],
  };
}

export const inside = (at: number | null, [from, to]: Span): boolean =>
  at !== null && at > from && at <= to;

/** データの始まりの時刻として見せる細かさ。公開のレポートに、PR の時刻そのものは入れない */
export const startOf = (first: number, tz: number): number => floor(first, 'hour', tz);

/** その前の期間の、これより多くが欠けていたら比べない */
const MISSING = 0.1;
/** その前の期間に、データの始まりより前がどれだけ入るかを見て、比べられないならその訳。比べられるなら空 */
export function lackOf(prev: Span, first: number, tz: number, before: string): string {
  if (first - prev[0] <= (prev[1] - prev[0]) * MISSING) return '';
  const [, month, day] = stamp(first, tz).slice(0, 10).split('-').map(Number);
  return `PR は ${month}/${day} からで、${before}のデータがそろっていないので、まだ比べられない。`;
}

export type Point = { label: string; value: number };
/** 時刻のあるものを、グラフの区切りごとに分ける。何も無かった区切りも、空のまま並べる */
export function byBucket<T>(
  items: readonly T[],
  at: (item: T) => number,
  { bucket, tz }: Period,
): { label: string; items: T[] }[] {
  const groups = Map.groupBy(items, (item) => floor(at(item), bucket, tz));
  const starts = [...groups.keys()].toSorted((a, b) => a - b);
  const [first, last] = [starts[0], starts.at(-1)];
  if (first === undefined || last === undefined) return [];
  return steps(first, last, BUCKET_MS[bucket]).map((start) => ({
    label: short(start, bucket, tz),
    items: groups.get(start) ?? [],
  }));
}

/** 時刻を、グラフの区切りごとに数える。何も無かった区切りも 0 で並べる */
export const perBucket = (times: readonly number[], period: Period): Point[] =>
  byBucket(times, (at) => at, period).map(({ label, items }) => ({ label, value: items.length }));
