import { ChartLineIcon } from '@soroe/icons/preact';

import { changes } from '../findings.ts';
import { percent, quantile, sum } from '../math.ts';
import { byBucket, inside, type Period, type Point, type Span } from '../period.ts';
import { definePlugin, type Panel } from '../plugin.ts';
import { BUCKET_MS, floor, short } from '../time.ts';
import { closesOf } from './issues.ts';
import {
  byOwn,
  CLUES,
  type Doubt,
  doubtsOf,
  judge,
  MOST,
  PURPOSES,
  REST,
  type Verdict,
} from './purpose.ts';
import { lines, type Merged, mergedOf, perRepo } from './shared.ts';
import { linker } from './tickets.ts';

const POINTS = /^(?:sp|points?|story[ -]?points?|estimate)[\s:/=-]*(\d+(?:\.\d+)?)$/i;
/** ラベルに書いた見積もり。無ければ null */
export function pointsOf(labels: readonly string[], pattern: RegExp = POINTS): number | null {
  for (const label of labels) {
    const found = pattern.exec(label)?.[1];
    if (found !== undefined && Number.isFinite(Number(found))) return Number(found);
  }
  return null;
}

/** by と detail は、見分けた手がかり。分け方を設定で決めていれば無い */
type Work = { at: number; number: number; purpose: string; lines: number } & Partial<
  Pick<Verdict, 'by' | 'detail'>
>;
type Data = {
  rows: Work[];
  names: string[];
  /** このリポジトリでは当てにしなかった手がかり */
  doubts: Doubt[];
  /** 見積もりのある PR と、終わった Issue と課題 */
  points: { at: number; value: number }[];
};

const WINDOWS = 8;
/** 新しい順。1 つは「直近」と同じ長さ。最初の PR より前にかかるものは入れない */
function windows(first: number, { now, last: [from] }: Period): Span[] {
  const width = now - from;
  return Array.from({ length: WINDOWS }, (_, i): Span => [
    now - (i + 1) * width,
    now - i * width,
  ]).filter(([start]) => start >= first);
}

const count = (rows: readonly { at: number }[], span: Span): number =>
  rows.filter(({ at }) => inside(at, span)).length;
const scored = (points: Data['points'], span: Span): number =>
  sum(points.filter(({ at }) => inside(at, span)).map(({ value }) => value));

/** 区切りごとの本数を、「直近」の長さでならしたもの。まだ終わっていない区切りは入れない */
function pace(rows: readonly Work[], period: Period): Point[] {
  const { now, last, bucket, tz } = period;
  const width = Math.round((now - last[0]) / BUCKET_MS[bucket]);
  const current = floor(now, bucket, tz);
  const done = byBucket([...rows, { at: now }], ({ at }) => at, period).slice(0, -1);
  if (rows.every(({ at }) => at >= current)) return [];
  return done.slice(width - 1).map(({ label }, i) => ({
    label,
    value:
      Math.round((sum(done.slice(i, i + width).map(({ items }) => items.length)) / width) * 10) /
      10,
  }));
}

const SHOWN = 20;
/** 何を見て分けたか。間違いに気付いて、設定で直せるように */
function reasons(rows: readonly Work[], doubts: readonly Doubt[]): Panel[] {
  const newest = rows.toSorted((a, b) => b.at - a.at).slice(0, SHOWN);
  return [
    {
      type: 'table',
      title: '何を見て分けたか（全期間）',
      head: ['手がかり', 'PR', '割合（%）'],
      rows: CLUES.flatMap((clue) => {
        const count = rows.filter(({ by }) => by === clue).length;
        return count === 0 ? [] : [[clue, count, percent(count, rows.length)]];
      }),
    },
    {
      type: 'table',
      title: `新しい ${newest.length} 本の見分け`,
      head: ['PR', '何のため', '手がかり'],
      rows: newest.map(({ number, purpose, by = '', detail = '' }) => [
        `#${number}`,
        purpose,
        detail === '' ? by : `${by}（${detail}）`,
      ]),
    },
    ...(doubts.length === 0
      ? []
      : [
          {
            type: 'table' as const,
            title: 'このリポジトリでは当てにしなかった手がかり',
            head: ['手がかり', 'それだけで見ると', '合っていた（%）', '比べた PR'],
            rows: doubts.map(({ by, purpose, right, count }) => [
              by,
              purpose,
              percent(right, count),
              count,
            ]),
          },
        ]),
  ];
}

export const velocity = definePlugin<Data>({
  name: 'velocity',
  title: '開発の速さと、力の配り方',
  icon: ChartLineIcon,
  group: '速さ',
  lead: '速さは量の数字で、価値ではない。前の自分たちとだけ比べる。',
  async collect({ repo }) {
    const { investments, points: pattern } = repo.options;
    const merged = mergedOf(await repo.pulls());
    const issues = repo.data.repo.issues ? await repo.data.issues() : [];
    const labelsOf = new Map(issues.map(({ number, labels }) => [number, labels]));
    // ファイルを読めなくても、PR の数字は出せる。読めなかったことは、ページの注意に出る
    const outside = await repo.data.tickets().catch(() => []);
    const ticketsOf = linker(outside);
    const toldBy = (pr: Merged): string[] => [
      ...closesOf(pr.body, repo.name).flatMap((number) => labelsOf.get(number) ?? []),
      ...ticketsOf(pr).flatMap(({ labels }) => labels),
    ];
    const doubts =
      investments === undefined
        ? doubtsOf(
            merged.map((pr) => ({ pr, closing: toldBy(pr) })),
            repo.categories,
          )
        : [];
    const own = investments?.slice(0, MOST).map(({ name }) => name) ?? PURPOSES;
    return {
      rows: merged.map((pr) => ({
        at: pr.merged,
        number: pr.number,
        ...(investments === undefined
          ? judge(pr, toldBy(pr), repo.categories, doubts)
          : { purpose: byOwn(pr, investments) }),
        lines: lines(pr),
      })),
      names: [...new Set([...own, REST])],
      doubts,
      points: [
        ...merged.map((pr) => ({ at: pr.merged, value: pointsOf(pr.labels, pattern) })),
        // やらないと決めて閉じたものは、終わった仕事ではない
        ...issues
          .filter(({ stateReason }) => stateReason !== 'not_planned' && stateReason !== 'duplicate')
          .map(({ closedAt, labels }) => ({ at: closedAt, value: pointsOf(labels, pattern) })),
        ...outside
          .filter(({ canceled }) => !canceled)
          .map(({ closedAt, points }) => ({ at: closedAt, value: points })),
      ].flatMap(({ at, value }) => (at === null || value === null ? [] : [{ at, value }])),
    };
  },
  panels({ rows, names, points, doubts }, { period }) {
    if (rows.length === 0) return [];
    const { last, prev, label } = period;
    const first = rows.reduce((least, { at }) => Math.min(least, at), Infinity);
    const spans = windows(first, period);
    const counts = spans.map((span) => count(rows, span));
    const used = names.filter((name) => rows.some(({ purpose }) => purpose === name));
    const inLast = rows.filter(({ at }) => inside(at, last));
    const inPrev = rows.filter(({ at }) => inside(at, prev));
    const panels: Panel[] = [
      {
        type: 'stat',
        label: `直近${label}に入った PR`,
        value: inLast.length,
        unit: '本',
        compare: { prev: inPrev.length },
      },
    ];
    // 4 つ無いと、幅が 1 回の多い少ないだけで決まる
    if (counts.length >= 4) {
      const [low, high] = [quantile(counts, 0.25), quantile(counts, 0.75)].map((value) =>
        Math.round(value ?? 0),
      );
      panels.push({
        type: 'stat',
        label: `次の${label}の見込み`,
        value: low === high ? `${low}` : `${low}〜${high}`,
        unit: '本',
        hint: `予測。これまでの ${counts.length} 回分の、真ん中の半分が入る幅`,
      });
    }
    if (points.length > 0)
      panels.push({
        type: 'stat',
        label: '終わったポイント',
        value: scored(points, last),
        unit: 'pt',
        hint: '見積もりのある、入った PR と終わった Issue や課題の合計',
        compare: { prev: scored(points, prev) },
      });
    panels.push(
      {
        type: 'line',
        title: `${period.bucketLabel}あたりに入った PR（${label}でならしたもの）`,
        unit: '本',
        points: pace(rows, period),
      },
      {
        type: 'stacked',
        title: `${period.bucketLabel}ごとの、何のための PR か`,
        unit: '本',
        // 使っていない名前も渡す。抜くと、リポジトリによって同じ名前の色が変わる
        series: names,
        points: byBucket(rows, ({ at }) => at, period).map(({ label: name, items }) => ({
          label: name,
          values: names.map((purpose) => items.filter((row) => row.purpose === purpose).length),
        })),
      },
      {
        type: 'table',
        title: '力の配り方（PR の本数の割合）',
        head: [
          '何のため',
          `直近${label}（%）`,
          'その前（%）',
          '全期間（%）',
          '全期間の PR',
          '全期間の行',
        ],
        rows: used.map((name) => {
          const share = (of: readonly Work[]) =>
            percent(of.filter(({ purpose }) => purpose === name).length, of.length);
          const mine = rows.filter(({ purpose }) => purpose === name);
          return [
            name,
            share(inLast),
            share(inPrev),
            share(rows),
            mine.length,
            sum(mine.map((row) => row.lines)),
          ];
        }),
      },
    );
    if (rows.some(({ by }) => by !== undefined)) panels.push(...reasons(rows, doubts));
    if (spans.length >= 2)
      panels.push({
        type: 'table',
        title: `${label}ずつの速さ（新しい順）`,
        head: ['始まり', 'PR', ...used, '行', ...(points.length > 0 ? ['ポイント'] : [])],
        rows: spans.map((span) => {
          const mine = rows.filter(({ at }) => inside(at, span));
          return [
            short(span[0], period.bucket, period.tz),
            mine.length,
            ...used.map((name) => mine.filter(({ purpose }) => purpose === name).length),
            sum(mine.map((row) => row.lines)),
            ...(points.length > 0 ? [scored(points, span)] : []),
          ];
        }),
      });
    return panels;
  },
  overview: (all, { period }) => [
    perRepo(`直近${period.label}`, ['PR', 'その前の PR', '直しの割合（%）', '行'], all, (data) => {
      const rows = data.flatMap((d) => d.rows);
      const mine = rows.filter(({ at }) => inside(at, period.last));
      const fixes = mine.filter(({ purpose }) => purpose === '直し').length;
      return [
        mine.length,
        count(rows, period.prev),
        [percent(fixes, mine.length), mine.length],
        sum(mine.map((row) => row.lines)),
      ];
    }),
  ],
  findings({ rows, names }, { period }) {
    const side = (name: string, span: Span) => {
      const mine = rows.filter(({ at }) => inside(at, span));
      return {
        value: percent(mine.filter(({ purpose }) => purpose === name).length, mine.length),
        count: mine.length,
      };
    };
    return changes(
      names
        .filter((name) => name !== REST)
        .map((name) => ({
          label: `「${name}」の PR の割合`,
          kind: 'percent' as const,
          unit: '%',
          last: side(name, period.last),
          prev: side(name, period.prev),
        })),
      period.label,
    ).filter(({ tone }) => tone !== 'thin');
  },
});
