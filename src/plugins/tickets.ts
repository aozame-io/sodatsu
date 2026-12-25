/** GitHub の外にある課題（Jira、Linear など）。設定の files.tickets に書いたときだけ出す。 */
import { ListChecksIcon } from '@soroe/icons/preact';

import type { TicketData } from '../data/types.ts';
import { changes } from '../findings.ts';
import type { Pull } from '../github/pulls.ts';
import { median, percent, quantile, round1, sum } from '../math.ts';
import { byBucket, inside, type Period, type Span } from '../period.ts';
import { definePlugin, type Panel } from '../plugin.ts';
import { DAY } from '../time.ts';
import { mergedOf, perRepo } from './shared.ts';

type Row = Pick<TicketData, 'createdAt' | 'startedAt' | 'closedAt' | 'canceled' | 'states'> & {
  /** 入った PR が、この課題の id を書いているか */
  linked: boolean;
};
type Data = { rows: Row[] };

/** `web-12-fix-login` の中の `web-12` も当たるように、区切りごとの続きを全部作る */
const LONGEST = 5;
const split = (text: string): string[] =>
  text
    .toLowerCase()
    .split(/[-_]+/)
    .filter((part) => part !== '');
/** PR の題名、ブランチの名前、本文に id が書いてある課題。数字だけの id は、ただの数と見分けられないので結ばない */
export function linker(
  tickets: readonly TicketData[],
): (pr: Pick<Pull, 'title' | 'branch' | 'body'>) => TicketData[] {
  const known = new Map(
    tickets
      .filter(({ id }) => /[a-z]/i.test(id) && /\d/.test(id))
      .map((one) => [split(one.id).join('-'), one]),
  );
  return ({ title, branch, body }) => {
    if (known.size === 0) return [];
    const found = new Set<TicketData>();
    for (const word of `${title} ${branch} ${body}`.match(/[A-Za-z\d]+(?:[-_]+[A-Za-z\d]+)*/g) ??
      []) {
      const parts = split(word);
      for (let from = 0; from < parts.length; from += 1)
        for (let to = from + 1; to <= Math.min(parts.length, from + LONGEST); to += 1) {
          const one = known.get(parts.slice(from, to).join('-'));
          if (one !== undefined) found.add(one);
        }
    }
    return [...found];
  };
}

const days = (from: number | null, to: number | null): number[] =>
  from === null || to === null ? [] : [(to - from) / DAY];
/** やめたものは、終わった仕事ではない */
const doneIn = (rows: readonly Row[], span: Span): Row[] =>
  rows.filter(({ closedAt, canceled }) => closedAt !== null && !canceled && inside(closedAt, span));

/** 状態ごとに、いた時間を足す。同じ状態に戻れば、合わせる */
export function stays({
  states,
  closedAt,
}: Pick<TicketData, 'states' | 'closedAt'>): Map<string, number> {
  const out = new Map<string, number>();
  if (closedAt === null) return out;
  for (const [i, { name, at }] of states.entries()) {
    const spent = Math.min(states[i + 1]?.at ?? closedAt, closedAt) - at;
    // 終わった後の状態（完了など）は、待っている時間ではない
    if (spent > 0) out.set(name, (out.get(name) ?? 0) + spent);
  }
  return out;
}

function statesTable(rows: readonly Row[]): Panel[] {
  const all = rows.filter(({ canceled }) => !canceled).map(stays);
  const total = sum(all.flatMap((one) => [...one.values()]));
  if (total === 0) return [];
  const names = [...new Set(all.flatMap((one) => [...one.keys()]))];
  return [
    {
      type: 'table',
      title: '状態ごとの時間（終わった課題の全期間）',
      head: ['状態', '全体に占める割合（%）', '中央値（日）', '75%点（日）', '課題'],
      rows: names
        .map((name) => ({ name, spent: all.flatMap((one) => one.get(name) ?? []) }))
        .toSorted((a, b) => sum(b.spent) - sum(a.spent))
        .map(({ name, spent }) => [
          name,
          percent(sum(spent), total),
          round1((median(spent) ?? 0) / DAY),
          round1((quantile(spent, 0.75) ?? 0) / DAY),
          spent.length,
        ]),
    },
  ];
}

function measure(rows: readonly Row[], span: Span) {
  const done = doneIn(rows, span);
  const [lead, cycle] = [
    done.flatMap((row) => days(row.createdAt, row.closedAt)),
    done.flatMap((row) => days(row.startedAt, row.closedAt)),
  ];
  return {
    done: done.length,
    lead: round1(median(lead)),
    cycle: round1(median(cycle)),
    cycles: cycle.length,
  };
}

export const tickets = definePlugin<Data>({
  name: 'tickets',
  title: '課題',
  icon: ListChecksIcon,
  group: '速さ',
  lead: 'GitHub の外の課題。設定の files に書いたファイルから読む。',
  async collect({ repo, period }) {
    const all = await repo.data.tickets();
    const linksOf = linker(all);
    const linked = new Set(mergedOf(await repo.pulls()).flatMap(linksOf));
    return {
      rows: all
        .filter(({ createdAt }) => createdAt <= period.now)
        .map((one) => ({
          createdAt: one.createdAt,
          startedAt: one.startedAt,
          closedAt: one.closedAt,
          canceled: one.canceled,
          states: one.states,
          linked: linked.has(one),
        })),
    };
  },
  panels({ rows }, { period }) {
    if (rows.length === 0) return [];
    const whole: Span = [0, period.now];
    const [last, prev, ever] = [
      measure(rows, period.last),
      measure(rows, period.prev),
      measure(rows, whole),
    ];
    const open = rows.filter(({ closedAt }) => closedAt === null);
    const done = doneIn(rows, whole);
    const panels: Panel[] = [
      {
        type: 'stat',
        label: '終わった課題',
        value: last.done,
        unit: '件',
        hint: 'やめたものは除く',
        compare: { prev: prev.done },
      },
      {
        type: 'stat',
        label: '作ってから終わるまで',
        value: last.lead,
        unit: '日',
        hint: `中央値。全期間は ${ever.lead ?? '—'} 日`,
        compare: { prev: prev.lead, better: 'down' },
      },
    ];
    if (ever.cycles > 0)
      panels.push({
        type: 'stat',
        label: '始めてから終わるまで',
        value: last.cycle,
        unit: '日',
        hint: `中央値。直近で始まりの分かる ${last.cycles} 件。全期間は ${ever.cycle ?? '—'} 日`,
        compare: { prev: prev.cycle, better: 'down' },
      });
    panels.push(
      {
        type: 'stat',
        label: 'まだ終わっていない課題',
        value: open.length,
        unit: '件',
        hint: `このうち、始めたと書いてあるもの ${open.filter(({ startedAt }) => startedAt !== null).length} 件`,
      },
      {
        type: 'stat',
        label: 'PR につながった課題',
        value: percent(done.filter(({ linked }) => linked).length, done.length),
        unit: '%',
        hint: `終わった ${done.length} 件のうち、入った PR に id が書いてあるもの`,
      },
      ...statesTable(rows),
      trend(done, period),
    );
    return panels;
  },
  overview: (all, { period }) => {
    if (all.every(({ data }) => data.rows.length === 0)) return [];
    return [
      perRepo(
        `直近${period.label}`,
        ['終わった課題', '作ってから終わるまで（日）', '始めてから終わるまで（日）'],
        all,
        (data) => {
          const last = measure(
            data.flatMap(({ rows }) => rows),
            period.last,
          );
          return [last.done, [last.lead, last.done], [last.cycle, last.cycles]];
        },
      ),
    ];
  },
  findings({ rows }, { period }) {
    const [last, prev] = [measure(rows, period.last), measure(rows, period.prev)];
    return changes(
      [
        {
          label: '課題を作ってから終わるまで',
          kind: 'amount',
          unit: '日',
          better: 'down',
          least: 0.5,
          counter: '件',
          last: { value: last.lead, count: last.done },
          prev: { value: prev.lead, count: prev.done },
        },
      ],
      period.label,
    );
  },
});

const trend = (done: readonly Row[], period: Period): Panel => ({
  type: 'bars',
  title: `${period.bucketLabel}ごとの、終わった課題`,
  unit: '件',
  points: byBucket(done, ({ closedAt }) => closedAt ?? 0, period).map(({ label, items }) => ({
    label,
    value: items.length,
  })),
});
