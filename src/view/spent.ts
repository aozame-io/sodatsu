/** PR が開いていた時間を、何に使ったか。期間ごとに数え、その前と比べる。画面の中でも動く。 */
import { sum } from '../math.ts';
import { inside, type Span } from '../period.ts';
import type { StallState } from '../plugins/stalls.ts';
import type { PullRow, Rows } from './rows.ts';
import type { Pace } from './summary.ts';
import type { Term } from './term.ts';
import type { Choices } from './view.ts';

/** 状態ごとの、ふつうの PR 1 本あたりの分。PR が無ければ null */
export type Spent = { state: StallState; last: number | null; prev: number | null };

/** 半分や 1 割に分けて言うのに要る本数 */
const LEAST = 10;
const byWait = (pulls: readonly PullRow[]): PullRow[] => pulls.toSorted((a, b) => a.wait - b.wait);
/**
 * ふつうの PR。マージまでの時間の順に並べた、真ん中の半分。長く開いていた PR が数本あるだけで、全体の答えが
 * 変わらないようにするため。平均を足すと、マージまでの時間になるのは、全部の平均と同じ
 */
function typical(pulls: readonly PullRow[]): PullRow[] {
  if (pulls.length < LEAST) return [...pulls];
  const cut = Math.floor(pulls.length / 4);
  return byWait(pulls).slice(cut, pulls.length - cut);
}

const minutesIn = (list: readonly PullRow[], state: StallState): number =>
  sum(
    list.flatMap(({ spent }) =>
      spent.filter((one) => one.state === state).map(({ minutes }) => minutes),
    ),
  );
const statesOf = (list: readonly PullRow[]): StallState[] => [
  ...new Set(list.flatMap(({ spent }) => spent.map(({ state }) => state))),
];

/** 長く開いていた 1 割。share は、開いていた時間の合計に占める割合（%）。state は、その中でいちばん長い所 */
export type Tail = { count: number; share: number; state: StallState };
export function tailIn(
  { pulls }: Pick<Rows, 'pulls'>,
  { last }: Pick<Term, 'last'>,
  { shown }: Pick<Choices, 'shown'>,
): Tail | null {
  const mine = pulls.filter((pr) => inside(pr.merged, last));
  const total = sum(mine.map(({ wait }) => wait));
  if (!shown.includes('stalls') || mine.length < LEAST || total === 0) return null;
  const long = byWait(mine).slice(-Math.ceil(mine.length / 10));
  const [state] = statesOf(long).toSorted((a, b) => minutesIn(long, b) - minutesIn(long, a));
  if (state === undefined) return null;
  return {
    count: long.length,
    share: Math.round((sum(long.map(({ wait }) => wait)) / total) * 100),
    state,
  };
}

const mean = (list: readonly PullRow[], state: StallState): number | null =>
  list.length === 0 ? null : minutesIn(list, state) / list.length;

/** 直近の長い順。どちらの期間にも無かった状態は出さない。「マージの停滞」を外したレポートでは空 */
export function spentIn(
  { pulls }: Pick<Rows, 'pulls'>,
  { last, prev }: Term,
  { shown }: Pick<Choices, 'shown'>,
): Spent[] {
  if (!shown.includes('stalls')) return [];
  const during = (span: Span) => typical(pulls.filter((pr) => inside(pr.merged, span)));
  const [now, before] = [during(last), during(prev)];
  return statesOf([...now, ...before])
    .map((state) => ({ state, last: mean(now, state), prev: mean(before, state) }))
    .toSorted((a, b) => (b.last ?? 0) - (a.last ?? 0));
}

export type Where = {
  /** grew は、遅くなった分がいちばん大きい所。shrank は、速くなった分。言い切れなければ、いちばん長い所 */
  how: 'grew' | 'shrank' | 'longest';
  top: Spent;
};

/**
 * どこで長くなったか。速さは中央値、内訳は真ん中の半分の平均なので、逆に動くことがまれにある。
 * 合計も同じ向きに動いたときだけ、伸びた・縮んだと言う。
 */
export function whereOf(all: readonly Spent[], pace: Pace): Where | null {
  const [longest] = all;
  if (longest === undefined || (longest.last ?? 0) === 0) return null;
  const sign = pace === 'slower' ? 1 : pace === 'faster' ? -1 : 0;
  const moved = (one: Spent): number => sign * ((one.last ?? 0) - (one.prev ?? 0));
  if (sign !== 0 && sum(all.map(moved)) > 0) {
    const [top] = all.toSorted((a, b) => moved(b) - moved(a));
    if (top !== undefined) return { how: sign > 0 ? 'grew' : 'shrank', top };
  }
  return { how: 'longest', top: longest };
}

/** 直近の時間のうち、その状態が占める割合（%） */
export const shareOf = (all: readonly Spent[], { last }: Spent): number =>
  ((last ?? 0) / sum(all.map((one) => one.last ?? 0))) * 100;
