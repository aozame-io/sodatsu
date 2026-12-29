/** 「概要」に出すもの。最初に「速くなったか」を言い、残りの動いた数字を、悪くなったものから並べる。 */
import type { Finding } from '../plugin.ts';
import { type Compared, compare, compareAll } from './compare.ts';
import { type MetricId, metricOf } from './metrics.ts';
import type { Screen } from './screen.ts';
import type { View } from './view.ts';

export type Pace = 'slower' | 'faster' | 'same' | 'unknown';
export type Summary = {
  /** 直近は、その前より速いか。unknown は、比べるだけの数が無い */
  pace: Pace;
  /** unknown のとき、比べられるようになる、いちばん短い長さ。無ければ null */
  longer: number | null;
  /** 速さの数字。1 つ目が pace の元 */
  speed: Compared[];
  /** 速さのほかに動いた数字。悪くなったものから、変化の大きい順 */
  moved: Compared[];
  still: Compared[];
  /** 画面の数字に無い気づき。悪くなったものが先 */
  others: Finding[];
};

/**
 * 速いかどうかは、マージ待ちだけで決める。リードタイムはリリースの時刻に引っぱられて逆に出ることがあり、
 * マージした本数は、細かく分ければ増える。どちらも並べて見せるだけにする。
 */
const SPEED: readonly MetricId[] = ['wait', 'lead', 'merged'];
const PACES: Record<Finding['tone'], Pace> = {
  bad: 'slower',
  good: 'faster',
  neutral: 'same',
  thin: 'unknown',
};
const RANK: Record<Finding['tone'], number> = { bad: 0, neutral: 1, good: 2, thin: 3 };

const paceOf = ({ finding, last, prev }: Compared): Pace => {
  if (last.value === null || prev.value === null) return 'unknown';
  return finding === null ? 'same' : PACES[finding.tone];
};

export function summaryOf(screen: Screen, { hours, limits }: View): Summary {
  const waitIn = (length: number): Compared => compare(screen, metricOf('wait'), length, limits);
  const pace = paceOf(waitIn(hours));
  const rest = compareAll(screen, hours, limits).filter(({ metric }) => !SPEED.includes(metric.id));
  const moved = rest.filter(({ finding }) => finding !== null && finding.tone !== 'thin');
  // 画面に無い気づきは、レポートと同じ長さで比べているときだけ出せる
  const others = hours === screen.choices.hours ? screen.findings : [];
  return {
    pace,
    longer:
      pace === 'unknown'
        ? (screen.choices.windows.find(
            (length) => length > hours && paceOf(waitIn(length)) !== 'unknown',
          ) ?? null)
        : null,
    speed: SPEED.map((id) => compare(screen, metricOf(id), hours, limits)),
    moved,
    still: rest.filter((item) => !moved.includes(item)),
    others: others.toSorted((a, b) => RANK[a.tone] - RANK[b.tone]),
  };
}
