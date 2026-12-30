/** 画面の数字を、直近とその前で比べる。 */
import { change, type Limits, type Side } from '../findings.ts';
import { lackOf } from '../period.ts';
import type { Finding } from '../plugin.ts';
import { HOUR } from '../time.ts';
import { type MetricId, type Metric, type Numbers, titleOf, METRICS } from './metrics.ts';
import { spanName, type Term } from './term.ts';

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
  /** データの始まり */
  first: number;
  tz: number;
  /** 期間ごとの数字。名前は Term の key */
  numbers: Readonly<Record<string, Readonly<Record<MetricId, Numbers>>>>;
};

export function compare(from: Counted, metric: Metric, term: Term, limits: Limits): Compared {
  const lack = lackOf(term.prev, from.first, from.tz, term.before);
  const { last, prev: got } = from.numbers[term.key]?.[metric.id] ?? {
    last: { value: null, count: 0 },
    prev: { value: null, count: 0 },
  };
  // 途中からの数字を並べると、比べたように見える
  const prev: Side = lack === '' ? got : { ...got, value: null };
  const { kind, unit, counter, better, least } = metric;
  const found = change(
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
    spanName((term.last[1] - term.last[0]) / HOUR),
    limits,
  );
  const finding: Finding | null = lack === '' ? found : { tone: 'thin', text: lack };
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
export const compareAll = (from: Counted, term: Term, limits: Limits): Compared[] =>
  METRICS.map((metric) => compare(from, metric, term, limits)).toSorted(
    (a, b) =>
      (a.finding === null ? 9 : ORDER[a.finding.tone]) -
        (b.finding === null ? 9 : ORDER[b.finding.tone]) || b.size - a.size,
  );
