/** PR が開いていた時間を、何に使ったか。期間ごとに数え、その前と比べる。画面の中でも動く。 */
import { sum } from '../math.ts';
import { inside, type Span } from '../period.ts';
import type { StallState } from '../plugins/stalls.ts';
import type { Rows } from './rows.ts';
import type { Pace } from './summary.ts';
import type { Term } from './term.ts';
import type { Choices } from './view.ts';

/** 状態ごとの、PR 1 本あたりの分。平均なのは、足すとマージまでの時間になるようにするため。PR が無ければ null */
export type Spent = { state: StallState; last: number | null; prev: number | null };

/** 直近の長い順。どちらの期間にも無かった状態は出さない。「マージの停滞」を外したレポートでは空 */
export function spentIn(
  { pulls }: Pick<Rows, 'pulls'>,
  { last, prev }: Term,
  { shown }: Pick<Choices, 'shown'>,
): Spent[] {
  if (!shown.includes('stalls')) return [];
  const during = (span: Span) => pulls.filter((pr) => inside(pr.merged, span));
  const [now, before] = [during(last), during(prev)];
  const states = new Set(
    [...now, ...before].flatMap(({ spent }) => spent.map(({ state }) => state)),
  );
  const mean = (list: typeof pulls, state: StallState): number | null =>
    list.length === 0
      ? null
      : sum(
          list.flatMap(({ spent }) =>
            spent.filter((one) => one.state === state).map(({ minutes }) => minutes),
          ),
        ) / list.length;
  return [...states]
    .map((state) => ({ state, last: mean(now, state), prev: mean(before, state) }))
    .toSorted((a, b) => (b.last ?? 0) - (a.last ?? 0));
}

export type Where = {
  /** grew は、遅くなった分がいちばん大きい所。shrank は、速くなった分。言い切れなければ、いちばん長い所 */
  how: 'grew' | 'shrank' | 'longest';
  top: Spent;
};

/**
 * どこで長くなったか。速さは中央値、内訳は平均なので、逆に動くことがある（長い PR が 1 本混ざったときなど）。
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
