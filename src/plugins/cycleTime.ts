import { changes } from '../findings.ts';
import { median, numbers, percent, quantile, round1, sum } from '../math.ts';
import { byBucket, inside, type Span } from '../period.ts';
import { definePlugin, type Panel } from '../plugin.ts';
import type { Weight } from '../rules.ts';
import { DAY, HOUR } from '../time.ts';
import { type Facts, facts } from './reviewed.ts';
import { perRepo } from './shared.ts';

/** 順番に並べると、始まりから入るまでが、重ならずに埋まる */
export const STAGES = ['作業', '最初のレビュー待ち', 'レビュー', 'マージ待ち', 'レビューなしで入るまで'] as const;
export type Stage = (typeof STAGES)[number];
type Row = {
  merged: number;
  weight: Weight;
  /** 始まりから入るまで（時間） */
  total: number;
  /** 通らなかった段階は null */
  stages: Record<Stage, number | null>;
};

const hours = (from: number, to: number): number => Math.max(0, to - from) / HOUR;

export function stagesOf({ pull, start, ready, reviews }: Facts, merged: number): Row {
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

const RANGES: readonly (readonly [until: number, label: string])[] = [
  [HOUR, '1時間まで'],
  [4 * HOUR, '4時間まで'],
  [DAY, '1日まで'],
  [3 * DAY, '3日まで'],
  [7 * DAY, '1週間まで'],
  [Infinity, '1週間より長い'],
];

const within = (rows: readonly Row[], span: Span): Row[] => rows.filter(({ merged }) => inside(merged, span));
const middle = (rows: readonly Row[]): number | null => round1(median(rows.map(({ total }) => total)));
const stage = (rows: readonly Row[], name: Stage): number[] => numbers(rows.map(({ stages }) => stages[name]));

export const cycleTime = definePlugin<Row[]>({
  name: 'cycle-time',
  title: 'サイクルタイム',
  lead: '最初のコミットから、PR が入るまで。どの段階で時間がかかっているかを見る。',
  async collect({ repo }) {
    return (await facts(repo)).flatMap((one) =>
      one.pull.merged === null ? [] : [stagesOf(one, one.pull.merged)],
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
        hint: `中央値。全期間は ${middle(rows) ?? '—'} 時間、遅い方の 1 割は ${round1(quantile(rows.map(({ total }) => total), 0.9)) ?? '—'} 時間より長い`,
        compare: { prev: middle(prev), better: 'down' },
      },
      ...used.map(
        (name): Panel => ({
          type: 'stat',
          label: name,
          value: round1(median(stage(last, name))),
          unit: '時間',
          hint: `中央値。直近の ${stage(last, name).length} 本`,
          compare: { prev: round1(median(stage(prev, name))), better: 'down' },
        }),
      ),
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
        head: ['段階', '全体に占める割合（%）', '中央値（時間）', '75%点（時間）', 'PR'],
        rows: used.map((name) => {
          const values = stage(rows, name);
          return [
            name,
            percent(sum(values), whole),
            round1(median(values)),
            round1(quantile(values, 0.75)),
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
          const mine = rows.filter(({ total }) => total * HOUR > from && total * HOUR <= until);
          return { label, value: mine.length };
        }),
      },
    ];
    return panels;
  },
  overview: (all, { period }) => [
    perRepo(
      `直近${period.label}`,
      ['マージ', 'サイクルタイム（時間）', ...STAGES.slice(0, 4).map((name) => `${name}（時間）`)],
      all,
      (data) => {
        const rows = within(data.flat(), period.last);
        return [
          rows.length,
          [middle(rows), rows.length],
          ...STAGES.slice(0, 4).map((name) => {
            const values = stage(rows, name);
            return [round1(median(values)), values.length] as const;
          }),
        ];
      },
    ),
  ],
  findings(rows, { period }) {
    const [last, prev] = [within(rows, period.last), within(rows, period.prev)];
    const side = (of: readonly Row[], name: Stage) => {
      const values = stage(of, name);
      return { value: round1(median(values)), count: values.length };
    };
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
