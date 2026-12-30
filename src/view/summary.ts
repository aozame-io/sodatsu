/** 「概要」に出すもの。最初に「速くなったか」を言い、残りの動いた数字を、悪くなったものから並べる。 */
import type { Finding } from '../plugin.ts';
import { type Compared, compare, compareAll } from './compare.ts';
import { metricOf } from './metrics.ts';
import type { Screen } from './screen.ts';
import { type Term, termOf } from './term.ts';
import type { View } from './view.ts';

export type Pace = 'slower' | 'faster' | 'same' | 'unknown';
export type Summary = {
  /** 直近は、その前より速いか。unknown は、比べるだけの数が無い */
  pace: Pace;
  /** unknown のとき、比べられる長さ。長いほうへ探し、無ければ短いほうへ。どちらも無ければ null */
  able: number | null;
  /** pace の元の、マージ待ち */
  wait: Compared;
  /** ほかの数字。悪くなったものから、変化の大きい順。変わらなかったものは後ろ */
  rest: Compared[];
  /** 画面の数字に無い気づき。悪くなったものが先 */
  others: Finding[];
};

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

/**
 * 速いかどうかは、マージ待ちだけで決める。リードタイムはリリースの時刻に引っぱられて逆に出ることがあり、
 * マージした本数は、細かく分ければ増える。どちらも、ほかの数字と並べて見せるだけにする。
 */
export function summaryOf(screen: Screen, { limits }: View, term: Term): Summary {
  const waitIn = (one: Term): Compared => compare(screen, metricOf('wait'), one, limits);
  const wait = waitIn(term);
  const { hours } = term;
  const pace = paceOf(wait);
  const ableNear = (from: number): number | null => {
    const known = screen.choices.windows.filter(
      (length) => paceOf(waitIn(termOf(screen.now, length))) !== 'unknown',
    );
    return known.find((length) => length > from) ?? known.at(-1) ?? null;
  };
  // 画面に無い気づきは、レポートと同じ長さで比べているときだけ出せる
  const others = hours === screen.choices.hours ? screen.findings : [];
  return {
    pace,
    able: pace === 'unknown' && hours !== null ? ableNear(hours) : null,
    wait,
    rest: compareAll(screen, term, limits).filter(({ metric }) => metric.id !== 'wait'),
    others: others.toSorted((a, b) => RANK[a.tone] - RANK[b.tone]),
  };
}
