/** レポートの期間と、比べる幅。 */
import { type Bucket, BUCKET_LABEL, BUCKET_MS, floor, short, WINDOW_LABEL, WINDOW_MS } from './time.ts';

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

export type Point = { label: string; value: number };
/** 時刻を、グラフの区切りごとに数える。何も無かった区切りも 0 で並べる */
export function perBucket(times: readonly number[], { bucket, tz }: Period): Point[] {
  const counts = new Map<number, number>();
  for (const at of times) {
    const start = floor(at, bucket, tz);
    counts.set(start, (counts.get(start) ?? 0) + 1);
  }
  const starts = [...counts.keys()].toSorted((a, b) => a - b);
  const [first, last] = [starts[0], starts.at(-1)];
  if (first === undefined || last === undefined) return [];
  const out: Point[] = [];
  for (let at = first; at <= last; at += BUCKET_MS[bucket])
    out.push({ label: short(at, bucket, tz), value: counts.get(at) ?? 0 });
  return out;
}
