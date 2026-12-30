/** 開いたままの PR の数と、ほかの PR の上に積んだ PR。 */
import { InboxIcon } from '@najimu/icons/preact';

import type { Pull } from '../github/pulls.ts';
import type { Point } from '../period.ts';
import { definePlugin } from '../plugin.ts';
import { DAY, HOUR, short, steps } from '../time.ts';
import { perRepo } from './shared.ts';

export type Stacked = {
  number: number;
  /** 下にある PR の数。いちばん下は 0 */
  below: number;
  /** これが入らないと入れない PR の数（孫も含む） */
  above: number;
};

/** 開いている PR の積み重なり。入れる先が、ほかの開いている PR のブランチなら、その上に積んでいる */
export function stackOf(pulls: readonly Pull[]): Stacked[] {
  const open = pulls.filter(({ state }) => state === 'open');
  const parentOf = (pr: Pull): Pull | undefined =>
    open.find((o) => o !== pr && o.branch === pr.base);
  const chain = (pr: Pull): Pull[] => {
    const out: Pull[] = [];
    // oxlint-disable-next-line no-restricted-syntax -- 積んだ先を 1 つずつ辿り、輪になっていれば止まる
    for (
      let at = parentOf(pr);
      at !== undefined && at !== pr && !out.includes(at);
      at = parentOf(at)
    )
      out.push(at);
    return out;
  };
  const chains = new Map(open.map((pr) => [pr, chain(pr)]));
  return open
    .map((pr) => ({
      number: pr.number,
      below: chains.get(pr)?.length ?? 0,
      above: [...chains.values()].filter((under) => under.includes(pr)).length,
    }))
    .filter(({ below, above }) => below + above > 0);
}

type Data = { pulls: Pick<Pull, 'created' | 'closed'>[]; stack: Stacked[]; open: number };

export const openPulls = definePlugin<Data>({
  name: 'open-pulls',
  title: '溜まっている PR',
  icon: InboxIcon,
  group: 'レビューと PR',
  follows: 'all',
  async collect({ repo }) {
    const pulls = await repo.pulls();
    return {
      pulls: pulls.map(({ created, closed }) => ({ created, closed })),
      stack: stackOf(pulls),
      open: pulls.filter(({ state }) => state === 'open').length,
    };
  },
  panels({ pulls, stack, open }, { period }) {
    if (pulls.length === 0) return [];
    const unit = period.bucket === 'hour' ? HOUR : DAY;
    const first = Math.min(...pulls.map(({ created }) => created));
    // 期間が長いときも、点は 60 個くらいにする
    const step = unit * Math.max(1, Math.ceil((period.now - first) / unit / 60));
    const points = steps(0, period.now - first, step)
      .toReversed()
      .map((ago): Point => {
        const at = period.now - ago;
        return {
          label: short(at, unit === HOUR ? 'hour' : 'day', period.tz),
          value: pulls.filter(({ created, closed }) => created <= at && (closed ?? Infinity) > at)
            .length,
        };
      });
    const bottoms = stack.filter(({ below }) => below === 0).toSorted((a, b) => b.above - a.above);
    return [
      { type: 'stat', label: '開いている PR', value: open, unit: '本' },
      {
        type: 'stat',
        label: 'ほかの PR の上に積んだもの',
        value: stack.filter(({ below }) => below > 0).length,
        unit: '本',
        hint:
          stack.length === 0
            ? '積み重なりは無い'
            : `いちばん深い所で、下に ${Math.max(...stack.map(({ below }) => below))} 本`,
      },
      { type: 'line', title: '開いている PR の数の推移', unit: '本', points },
      ...(stack.length === 0
        ? []
        : [
            {
              type: 'table' as const,
              title: '積み重なりの、いちばん下にある PR',
              head: ['PR', '入ると先へ進める PR'],
              rows: bottoms.map(({ number, above }) => [`#${number}`, above]),
            },
          ]),
    ];
  },
  overview: (all) => [
    perRepo('今', ['開いている PR', 'ほかの PR の上に積んだもの'], all, (data) => [
      data.reduce((n, d) => n + d.open, 0),
      data.flatMap((d) => d.stack).filter(({ below }) => below > 0).length,
    ]),
  ],
});
