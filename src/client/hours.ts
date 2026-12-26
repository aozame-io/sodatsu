/** 時間の流れを、区切りごとの行に分ける。 */
import { type Bucket, BUCKET_MS, floor, steps } from '../time.ts';
import type { DirectRow, PullRow, Rows } from '../view/rows.ts';

type Red = { from: number; to: number };
/** 1 行。区切りが日や週のときも、これを使う */
export type Row = {
  at: number;
  pulls: PullRow[];
  direct: DirectRow[];
  releases: Rows['releases'];
  red: Red[];
};

export function rowsBy(rows: Rows, bucket: Bucket): Row[] {
  const { tz, now } = rows;
  const red = rows.red.map(({ from, to }) => ({ from, to: to ?? now }));
  const width = BUCKET_MS[bucket];
  const start = (at: number): number => floor(at, bucket, tz);
  const byHour = Map.groupBy(rows.pulls, (pr) => start(pr.merged));
  const direct = Map.groupBy(rows.direct, (one) => start(one.at));
  // 新しい順
  const slots = steps(start(rows.first), start(now), width).toReversed();
  return slots.map((at) => {
    const end = Math.min(at + width, now);
    return {
      at,
      pulls: (byHour.get(at) ?? []).toSorted((a, b) => a.merged - b.merged),
      direct: direct.get(at) ?? [],
      releases: rows.releases.filter((r) => r.at >= at && r.at < at + width),
      red: red
        .filter((r) => r.from < end && r.to > at)
        .map((r) => ({ from: Math.max(r.from, at), to: Math.min(r.to, end) })),
    };
  });
}
/** どれかが赤かった分。いくつものリポジトリが同時に赤くても、二重には数えない */
export function redMinutes({ red }: Pick<Row, 'red'>): number {
  let [sum, end] = [0, -Infinity];
  // oxlint-disable-next-line no-restricted-syntax -- 重なりを除くため、ここまでの終わりを持って進む
  for (const { from, to } of red.toSorted((a, b) => a.from - b.from)) {
    sum += Math.max(0, to - Math.max(from, end));
    end = Math.max(end, to);
  }
  return Math.round(sum / 60_000);
}
export const quiet = (hour: Row): boolean =>
  hour.pulls.length === 0 &&
  hour.direct.length === 0 &&
  hour.releases.length === 0 &&
  hour.red.length === 0;
