import { HistoryIcon } from '@najimu/icons/preact';

import { changes } from '../findings.ts';
import { median, numbers, percent, quantile, roundHours, sum } from '../math.ts';
import { byBucket, inside, type Span } from '../period.ts';
import { definePlugin, type Panel } from '../plugin.ts';
import type { Weight } from '../rules.ts';
import { type Facts, facts, type Hours, hoursOf } from './reviewed.ts';
import { perRepo, hoursCell } from './shared.ts';

/** 順番に並べると、始まりから入るまでが、重ならずに埋まる */
const STAGES = [
  '作業',
  '最初のレビュー待ち',
  'レビュー',
  'マージ待ち',
  'レビューなしで入るまで',
] as const;
export type Stage = (typeof STAGES)[number];
type Row = {
  merged: number;
  weight: Weight;
  /** 始まりから入るまで（時間） */
  total: number;
  /** 通らなかった段階は null */
  stages: Record<Stage, number | null>;
};

export function stagesOf(
  { pull, start, ready, reviews }: Facts,
  merged: number,
  hours: Hours,
): Row {
  const first = reviews[0]?.submittedAt ?? null;
  // 承認の後に足した質問で、レビューが続いていたことにしない。承認が無ければ、最後のレビューで終わったとみなす
  const done =
    reviews.findLast(({ state }) => state === 'APPROVED')?.submittedAt ??
    reviews.at(-1)?.submittedAt ??
    null;
  return {
    merged,
    weight: pull.weight,
    total: hours(start, merged),
    stages: {
      作業: hours(start, ready),
      最初のレビュー待ち: first === null ? null : hours(ready, first),
      レビュー: first === null || done === null ? null : hours(first, done),
      マージ待ち: done === null ? null : hours(done, merged),
      レビューなしで入るまで: first === null ? hours(ready, merged) : null,
    },
  };
}

/** どれも時間 */
const RANGES: readonly (readonly [until: number, label: string])[] = [
  [1, '1時間まで'],
  [4, '4時間まで'],
  [24, '24時間まで'],
  [72, '72時間まで'],
  [168, '168時間まで'],
  [Infinity, 'もっと長い'],
];

const within = (rows: readonly Row[], span: Span): Row[] =>
  rows.filter(({ merged }) => inside(merged, span));
const middle = (rows: readonly Row[]): number | null =>
  roundHours(median(rows.map(({ total }) => total)));
const stage = (rows: readonly Row[], name: Stage): number[] =>
  numbers(rows.map(({ stages }) => stages[name]));

const side = (rows: readonly Row[], name: Stage) => {
  const values = stage(rows, name);
  return { value: roundHours(median(values)), count: values.length };
};

export const cycleTime = definePlugin<Row[]>({
  name: 'cycle-time',
  title: 'サイクルタイム',
  icon: HistoryIcon,
  group: '速さ',
  follows: 'term',
  lead: '最初のコミットから、PR が入るまで。どの段階で時間がかかっているかを見る。',
  async collect({ repo, period }) {
    const hours = hoursOf(repo, period);
    const allFacts = await facts(repo);
    return allFacts.flatMap((one) =>
      one.pull.merged === null ? [] : [stagesOf(one, one.pull.merged, hours)],
    );
  },
  panels(rows, { period }) {
    if (rows.length === 0) return [];
    const [last, prev] = [within(rows, period.last), within(rows, period.prev)];
    const whole = sum(rows.map(({ total }) => total));
    const used = STAGES.filter((name) => stage(rows, name).length > 0);
    const panels: Panel[] = [
      {
        type: 'stat',
        label: 'サイクルタイム',
        value: middle(last),
        unit: '時間',
        hint: `中央値。全期間は ${hoursCell(middle(rows)) ?? '—'}、遅い方の 1 割は ${
          hoursCell(
            roundHours(
              quantile(
                rows.map(({ total }) => total),
                0.9,
              ),
            ),
          ) ?? '—'
        }より長い`,
        compare: { prev: middle(prev), better: 'down' },
      },
      ...used.map((name): Panel => ({
        type: 'stat',
        label: name,
        value: roundHours(median(stage(last, name))),
        unit: '時間',
        hint: `中央値。直近の ${stage(last, name).length} 本`,
        compare: { prev: roundHours(median(stage(prev, name))), better: 'down' },
      })),
      {
        type: 'line',
        title: `${period.bucketLabel}ごとの、サイクルタイムの中央値`,
        unit: '時間',
        // 1 本も入らなかった区切りを 0 時間と描くと、いちばん速く見えてしまう
        points: byBucket(rows, ({ merged }) => merged, period).flatMap(({ label, items }) => {
          const value = middle(items);
          return value === null ? [] : [{ label, value }];
        }),
      },
      {
        type: 'table',
        title: '段階ごとの時間（全期間）',
        head: ['段階', '全体に占める割合（%）', '中央値', '75%点', 'PR'],
        rows: used.map((name) => {
          const values = stage(rows, name);
          return [
            name,
            percent(sum(values), whole),
            hoursCell(roundHours(median(values))),
            hoursCell(roundHours(quantile(values, 0.75))),
            values.length,
          ];
        }),
      },
      {
        type: 'bars',
        horizontal: true,
        title: '入るまでにかかった時間の散らばり（全期間）',
        unit: '本',
        points: RANGES.map(([until, label], i) => {
          const from = RANGES[i - 1]?.[0] ?? -1;
          const mine = rows.filter(({ total }) => total > from && total <= until);
          return { label, value: mine.length };
        }),
      },
    ];
    return panels;
  },
  overview: (all, { period }) => [
    perRepo(
      `直近${period.label}`,
      ['マージ', 'サイクルタイム', ...STAGES.slice(0, 4)],
      all,
      (data) => {
        const rows = within(data.flat(), period.last);
        return [
          rows.length,
          [middle(rows), rows.length, '時間'],
          ...STAGES.slice(0, 4).map((name) => {
            const values = stage(rows, name);
            return [roundHours(median(values)), values.length, '時間'] as const;
          }),
        ];
      },
    ),
  ],
  findings(rows, { period }) {
    const [last, prev] = [within(rows, period.last), within(rows, period.prev)];
    const slow = { kind: 'amount', unit: '時間', better: 'down', least: 1 } as const;
    return changes(
      [
        {
          ...slow,
          label: 'サイクルタイム',
          last: { value: middle(last), count: last.length },
          prev: { value: middle(prev), count: prev.length },
        },
        ...(['最初のレビュー待ち', 'レビュー'] as const).map((name) => ({
          ...slow,
          label: `${name}の時間`,
          last: side(last, name),
          prev: side(prev, name),
        })),
      ],
      period.label,
    );
  },
});
