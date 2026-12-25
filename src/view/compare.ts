/** 画面の数字を、直近とその前で比べる。 */
import { change, type Limits, type Side } from '../findings.ts';
import type { Finding } from '../plugin.ts';
import { type MetricId, type Metric, type Numbers, titleOf, spanName, METRICS } from './metrics.ts';

/** CI の時間は散らばりが小さいので、ほかの半分の変化から取り上げる（1.5 倍なら 1.25 倍から） */
const ratioOf = (id: MetricId, { ratio }: Limits): number =>
  id === 'ciTime' ? 1 + (ratio - 1) / 2 : ratio;

export type Compared = {
  metric: Metric;
  last: Side;
  prev: Side;
  /** しきい値を越えなければ null */
  finding: Finding | null;
  /** 変化の大きさ。しきい値ちょうどで 1 */
  size: number;
};
/** 数字を引くのに要るもの。画面に渡す Screen の一部 */
export type Counted = {
  branch: string;
  /** 「直近」の長さ（時間）ごとの数字 */
  numbers: Readonly<Record<string, Readonly<Record<MetricId, Numbers>>>>;
};

export function compare(from: Counted, metric: Metric, hours: number, limits: Limits): Compared {
  const { last, prev } = from.numbers[hours]?.[metric.id] ?? {
    last: { value: null, count: 0 },
    prev: { value: null, count: 0 },
  };
  const { kind, unit, counter, better, least } = metric;
  const finding = change(
    {
      label: titleOf(metric, from.branch),
      kind,
      unit,
      counter,
      last,
      prev,
      ratio: ratioOf(metric.id, limits),
      ...(better === undefined ? {} : { better }),
      ...(least === undefined ? {} : { least }),
    },
    spanName(hours),
    limits,
  );
  let size = 0;
  if (last.value !== null && prev.value !== null) {
    const [low, high] = [Math.min(last.value, prev.value), Math.max(last.value, prev.value)];
    size =
      kind === 'percent'
        ? (high - low) / limits.points
        : Math.log(Math.max(high, 0.1) / Math.max(low, 0.1)) / Math.log(ratioOf(metric.id, limits));
  }
  return { metric, last, prev, finding, size };
}

const ORDER: Record<Finding['tone'], number> = { bad: 0, good: 1, neutral: 2, thin: 3 };
/** 悪くなったものから、変化の大きい順。変わらなかったものは後ろ */
export const compareAll = (from: Counted, hours: number, limits: Limits): Compared[] =>
  METRICS.map((metric) => compare(from, metric, hours, limits)).toSorted(
    (a, b) =>
      (a.finding === null ? 9 : ORDER[a.finding.tone]) -
        (b.finding === null ? 9 : ORDER[b.finding.tone]) || b.size - a.size,
  );
