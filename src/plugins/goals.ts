import { FlagIcon } from '@najimu/icons/preact';

import type { RepoOptions } from '../github/repo.ts';
import { round1 } from '../math.ts';
import { inside, type Span } from '../period.ts';
import { type Cell, type CollectContext, definePlugin, type Panel } from '../plugin.ts';
import { stagesOf } from './cycleTime.ts';
import { facts, hoursOf } from './reviewed.ts';
import { lines, share } from './shared.ts';

type Merged = {
  at: number;
  lines: number;
  reviewed: boolean;
  /** 最初のレビュー待ち（時間）。レビューが無ければ null */
  waited: number | null;
  /** サイクルタイム（時間） */
  cycle: number;
};
/** 開いている、下書きでない PR。時間は今まで */
type Open = { number: number; lines: number; waiting: number | null; cycle: number };
type Goals = {
  wanted: NonNullable<RepoOptions['goals']>;
  merged: Merged[];
  open: Open[];
  /** どの PR も、開いてから閉じるまで。開いていれば null。下書きだったかは分からないので、入れておく */
  spans: { from: number; to: number | null }[];
};

type Rule = {
  text: string;
  /** 守れたか。目標に関わらない PR は null */
  kept: (row: Merged) => boolean | null;
  /** 開いている PR が、もう越えているときの今の値 */
  over: (row: Open) => string | null;
};

const asHours = (value: number): string => `${round1(value)?.toLocaleString('ja-JP')} 時間`;

async function read({ repo, period }: CollectContext): Promise<Goals | null> {
  const wanted = repo.options.goals;
  if (wanted === undefined) return null;
  const hours = hoursOf(repo, period);
  const pulls = await repo.data.pulls();
  const drafts = new Set(pulls.filter(({ draft }) => draft).map(({ number }) => number));
  const all = await facts(repo);
  return {
    wanted,
    merged: all.flatMap((one): Merged[] => {
      const { pull } = one;
      if (pull.merged === null) return [];
      const { total, stages } = stagesOf(one, pull.merged, hours);
      return [
        {
          at: pull.merged,
          lines: lines(pull),
          reviewed: one.reviews.length > 0,
          waited: stages.最初のレビュー待ち,
          cycle: total,
        },
      ];
    }),
    open: all.flatMap(({ pull, ready, start, reviews }): Open[] =>
      pull.state !== 'open' || drafts.has(pull.number)
        ? []
        : [
            {
              number: pull.number,
              lines: lines(pull),
              waiting: reviews.length > 0 ? null : hours(ready, period.now),
              cycle: hours(start, period.now),
            },
          ],
    ),
    spans: all.map(({ pull }) => ({ from: pull.created, to: pull.closed })),
  };
}

function rulesOf({ reviewHours, cycleHours, lines: most, reviewed }: Goals['wanted']): Rule[] {
  const rules: Rule[] = [];
  if (reviewHours !== undefined)
    rules.push({
      text: `最初のレビューを ${reviewHours} 時間以内に`,
      kept: ({ waited }) => (waited === null ? null : waited <= reviewHours),
      over: ({ waiting }) => (waiting !== null && waiting > reviewHours ? asHours(waiting) : null),
    });
  if (cycleHours !== undefined)
    rules.push({
      text: `最初のコミットから ${cycleHours} 時間以内に入れる`,
      kept: ({ cycle }) => cycle <= cycleHours,
      over: ({ cycle }) => (cycle > cycleHours ? asHours(cycle) : null),
    });
  if (most !== undefined)
    rules.push({
      text: `PR 1 本を ${most.toLocaleString('ja-JP')} 行までに`,
      kept: (row) => row.lines <= most,
      over: (row) => (row.lines > most ? `${row.lines.toLocaleString('ja-JP')} 行` : null),
    });
  if (reviewed === true)
    rules.push({
      text: 'ほかの人のレビューを通してから入れる',
      kept: (row) => row.reviewed,
      over: () => null,
    });
  return rules;
}

export const goals = definePlugin<Goals | null>({
  name: 'goals',
  title: '決めた目標',
  icon: FlagIcon,
  group: '速さ',
  follows: 'term',
  lead: '設定の goals に書いた目標を、どれだけ守れたか。PR ごとに数え、人ごとには数えない。',
  collect: read,
  panels(data, { period }) {
    if (data === null) return [];
    const { wanted, merged, open, spans } = data;
    /** 1 つ前の期間の終わりに、開いていた本数 */
    const before = spans.filter(
      ({ from, to }) => from <= period.prev[1] && (to ?? Infinity) > period.prev[1],
    ).length;
    const rules = rulesOf(wanted);
    const panels: Panel[] = [];
    const most = wanted.openPulls;
    if (most !== undefined)
      panels.push({
        type: 'stat',
        label: `開いている PR（目標は ${most} 本まで）`,
        value: open.length,
        unit: '本',
        hint:
          open.length > most
            ? `目標より ${open.length - most} 本多い。下書きは除く`
            : '目標の中。下書きは除く',
        compare: { prev: before, better: 'down' },
      });
    if (rules.length === 0) return panels;
    const met = (rule: Rule, span: Span | null) =>
      share(merged.filter(({ at }) => span === null || inside(at, span)).map(rule.kept));
    panels.push({
      type: 'table',
      title: '目標を守れた PR の割合',
      head: ['目標', `直近${period.label}（%）`, 'その前（%）', '全期間（%）', '直近で数えた PR'],
      rows: rules.map((rule) => {
        const last = met(rule, period.last);
        return [
          rule.text,
          last.value,
          met(rule, period.prev).value,
          met(rule, null).value,
          last.count,
        ];
      }),
    });
    const late = open.flatMap((row) =>
      rules.flatMap((rule): Cell[][] => {
        const now = rule.over(row);
        return now === null ? [] : [[`#${row.number}`, rule.text, now]];
      }),
    );
    if (late.length > 0)
      panels.push({
        type: 'table',
        title: 'いま、目標を越えている PR',
        head: ['PR', '目標', 'いま'],
        rows: late,
      });
    return panels;
  },
  findings(data) {
    if (data === null) return [];
    const { wanted, open } = data;
    const late = open.filter((row) => rulesOf(wanted).some((rule) => rule.over(row) !== null));
    const names = late
      .slice(0, 5)
      .map(({ number }) => `#${number}`)
      .join('、');
    const most = wanted.openPulls;
    return [
      ...(late.length === 0
        ? []
        : [
            {
              tone: 'neutral' as const,
              text: `目標を越えている、開いた PR が ${late.length} 本ある（${names}${late.length > 5 ? ' ほか' : ''}）。`,
            },
          ]),
      ...(most === undefined || open.length <= most
        ? []
        : [
            {
              tone: 'neutral' as const,
              text: `開いている PR が ${open.length} 本で、目標の ${most} 本より多い。`,
            },
          ]),
    ];
  },
});
