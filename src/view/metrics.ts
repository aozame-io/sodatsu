/** 画面に出す数字。数え方は標準の指標と同じ関数を使い、期間としきい値だけを外から受け取る。 */
import { type Change, change, type Limits, type Side } from '../findings.ts';
import { median, percent, round1 } from '../math.ts';
import { inside, type Span } from '../period.ts';
import type { Finding, GROUPS } from '../plugin.ts';
import { share } from '../plugins/shared.ts';
import { DAY, HOUR } from '../time.ts';
import type { PullRow, Rows } from './rows.ts';

export type MetricId = 'firstPass' | 'ciTime' | 'wait' | 'lines' | 'mainFail' | 'lead' | 'merged';
export type Metric = {
  id: MetricId;
  /** レポートの「変わった所」と同じ名前。{branch} は既定ブランチの名前になる */
  title: string;
  /** 分類。同じ分類の変化は、「めくる」で 1 枚にまとめる */
  group: (typeof GROUPS)[number];
  /** くわしい数字のある、標準のプラグインの名前 */
  plugin: string;
  /** 数え方の 1 文 */
  how: string;
  unit: string;
  counter: string;
  kind: Change['kind'];
  better?: 'up' | 'down';
  least?: number;
  of: (rows: Rows, span: Span) => Side;
  /** その数字を動かした側の PR。目立つ順 */
  pulls: (rows: Rows, span: Span) => { pull: PullRow; note: string }[];
  /** pulls の並べ方 */
  pullsTitle: string;
};

const during = (rows: Rows, span: Span): PullRow[] =>
  rows.pulls.filter((pr) => inside(pr.merged, span));
const middle = (values: readonly number[]): Side => ({
  value: round1(median(values)),
  count: values.length,
});
const top = (
  pulls: readonly PullRow[],
  size: (pr: PullRow) => number,
  note: (pr: PullRow) => string,
): { pull: PullRow; note: string }[] =>
  pulls.toSorted((a, b) => size(b) - size(a)).map((pull) => ({ pull, note: note(pull) }));

export const show = (value: number): string => round1(value)?.toLocaleString('ja-JP') ?? '—';
export const long = (minutes: number): string =>
  minutes >= 90 ? `${show(minutes / 60)}時間` : `${show(minutes)}分`;

/** 落ちた訳を短く。落ちていなければ空 */
export function fell({ fails, brokeMain }: PullRow, branch: string): string {
  const own = fails !== null && fails > 0 ? `PR の CI が${fails}回` : '';
  const main = brokeMain === true ? `${branch} の CI が` : '';
  return own === '' && main === '' ? '' : `${[own, main].filter(Boolean).join('、')}落ちた`;
}

/** 最初のコミットからリリースまでの分。まだ出ていなければ 0 */
const leadOf = (pr: PullRow): number =>
  pr.released === null || pr.firstCommit === null ? 0 : (pr.released - pr.firstCommit) / 60_000;

export const METRICS: readonly Metric[] = [
  {
    id: 'firstPass',
    title: '一発で通った PR の割合',
    group: 'CI と品質',
    plugin: 'agent-pulls',
    how: 'CI が一度も落ちず、入れた後の既定ブランチも落とさなかった PR の割合',
    unit: '%',
    counter: '本',
    kind: 'percent',
    better: 'up',
    of: (rows, span) => share(during(rows, span).map((pr) => pr.firstPass)),
    pullsTitle: '落ちた PR（回数の多い順）',
    pulls: (rows, span) =>
      top(
        during(rows, span).filter((pr) => pr.firstPass === false),
        (pr) => (pr.fails ?? 0) + Number(pr.brokeMain === true),
        (pr) => fell(pr, rows.branch),
      ),
  },
  {
    id: 'ciTime',
    title: 'PR の CI にかかる時間',
    group: 'CI と品質',
    plugin: 'ci-time',
    how: 'CI が始まってから終わるまでの中央値。一度で通った回だけ',
    unit: '分',
    counter: '回',
    kind: 'amount',
    better: 'down',
    least: 1,
    of: (rows, span) =>
      middle(
        rows.pullRuns.filter((r) => r.ok && r.once && inside(r.start, span)).map((r) => r.minutes),
      ),
    pullsTitle: 'CI が長かった PR',
    pulls: (rows, span) => {
      const slowest = new Map<number, number>();
      rows.pullRuns.forEach((run) => {
        if (run.ok && run.once && run.pull !== null && inside(run.start, span))
          slowest.set(run.pull, Math.max(slowest.get(run.pull) ?? 0, run.minutes));
      });
      return top(
        rows.pulls.filter((pr) => slowest.has(pr.id)),
        (pr) => slowest.get(pr.id) ?? 0,
        (pr) => `CI ${long(slowest.get(pr.id) ?? 0)}`,
      );
    },
  },
  {
    id: 'wait',
    title: 'マージ待ち',
    group: '速さ',
    plugin: 'stalls',
    how: 'PR を開いてからマージまでの中央値',
    unit: '分',
    counter: '本',
    kind: 'amount',
    better: 'down',
    least: 10,
    of: (rows, span) => middle(during(rows, span).map((pr) => pr.wait)),
    pullsTitle: '待ちが長かった PR',
    pulls: (rows, span) =>
      top(
        during(rows, span),
        (pr) => pr.wait,
        (pr) => long(pr.wait),
      ),
  },
  {
    id: 'lines',
    title: 'PR 1 本の行数（中央値）',
    group: '量と大きさ',
    plugin: 'size',
    how: '足した行と消した行の合計の中央値。生成物は除く',
    unit: '行',
    counter: '本',
    kind: 'amount',
    better: 'down',
    least: 50,
    of: (rows, span) => middle(during(rows, span).map((pr) => pr.lines)),
    pullsTitle: '行の多かった PR',
    pulls: (rows, span) =>
      top(
        during(rows, span),
        (pr) => pr.lines,
        (pr) => `${show(pr.lines)}行`,
      ),
  },
  {
    id: 'mainFail',
    title: '{branch} の CI が落ちた割合',
    group: 'CI と品質',
    plugin: 'rework',
    how: 'PR を入れた後などの、既定ブランチの CI が落ちた割合',
    unit: '%',
    counter: '回',
    kind: 'percent',
    better: 'down',
    of: (rows, span) => {
      const runs = rows.mainRuns.filter((run) => inside(run.start, span));
      return {
        value: percent(runs.filter((run) => !run.ok).length, runs.length),
        count: runs.length,
      };
    },
    pullsTitle: '落ちた回の PR（新しい順）',
    pulls: (rows, span) => {
      const bad = new Set(
        rows.mainRuns.filter((run) => !run.ok && inside(run.start, span)).map((run) => run.pull),
      );
      return top(
        rows.pulls.filter((pr) => bad.has(pr.id)),
        (pr) => pr.merged,
        () => `${rows.branch} の CI が落ちた`,
      );
    },
  },
  {
    id: 'lead',
    title: '変更のリードタイム',
    group: '速さ',
    plugin: 'delivery',
    how: '最初のコミットから、次のリリースまでの中央値。リリース待ちの PR は入らない',
    unit: '時間',
    counter: '本',
    kind: 'amount',
    better: 'down',
    least: 1,
    of: (rows, span) =>
      middle(
        during(rows, span).flatMap((pr) =>
          pr.released === null || pr.firstCommit === null
            ? []
            : [(pr.released - pr.firstCommit) / HOUR],
        ),
      ),
    pullsTitle: 'リリースまで長かった PR',
    pulls: (rows, span) =>
      top(
        during(rows, span).filter((pr) => leadOf(pr) > 0),
        leadOf,
        (pr) => long(leadOf(pr)),
      ),
  },
  {
    id: 'merged',
    title: 'マージした PR',
    group: '量と大きさ',
    plugin: 'output',
    how: '既定ブランチに入った PR の本数',
    unit: '本',
    counter: '本',
    kind: 'amount',
    of: (rows, span) => {
      const { length } = during(rows, span);
      return { value: length, count: length };
    },
    pullsTitle: '新しい PR',
    pulls: (rows, span) =>
      top(
        during(rows, span),
        (pr) => pr.merged,
        (pr) => `${pr.viewpoint}・${show(pr.lines)}行`,
      ),
  },
];
export function metricOf(id: MetricId): Metric {
  const found = METRICS.find((m) => m.id === id);
  if (found === undefined) throw new Error(`「${id}」という数字は無い`);
  return found;
}

export const titleOf = ({ title }: Metric, branch: string): string =>
  title.replace('{branch}', branch);

/** 「直近」の長さの呼び方。24時間、7日 */
export const spanName = (hours: number): string =>
  hours < 48 ? `${hours}時間` : `${show(hours / 24)}日`;

/** 直近と、その前の同じ長さ */
export const spans = (now: number, hours: number): { last: Span; prev: Span } => ({
  last: [now - hours * HOUR, now],
  prev: [now - 2 * hours * HOUR, now - hours * HOUR],
});

/** 棒 1 本ぶんの数字。from から to まで */
export type Bar = Side & { from: number; to: number };
export type Numbers = { last: Side; prev: Side; /** 古い順。後ろの半分が直近 */ bars: Bar[] };

/** 直近を何本の棒に分けるか。7 日と 14 日は 7 本、4 週は週ごと */
const PARTS: Readonly<Record<number, number>> = { 168: 7, 336: 7, 672: 4 };
export const partsOf = (hours: number): number => PARTS[hours] ?? 8;

export function numbersOf(rows: Rows, metric: Metric, hours: number): Numbers {
  const span = spans(rows.now, hours);
  const parts = partsOf(hours);
  const step = (hours * HOUR) / parts;
  return {
    last: metric.of(rows, span.last),
    prev: metric.of(rows, span.prev),
    bars: Array.from({ length: parts * 2 }, (_, i) => {
      const from = rows.now - (parts * 2 - i) * step;
      return { from, to: from + step, ...metric.of(rows, [from, from + step]) };
    }),
  };
}

/** CI の時間は散らばりが小さいので、ほかの半分の変化から取り上げる（1.5 倍なら 1.25 倍から） */
const ratioOf = (id: MetricId, { ratio }: Limits): number =>
  id === 'ciTime' ? 1 + (ratio - 1) / 2 : ratio;

export type Compared = {
  metric: Metric;
  last: Side;
  prev: Side;
  /** しきい値を越えなければ null */
  finding: Finding | null;
  /** 変化の大きさ。しきい値ちょうどで 1 */
  size: number;
};
/** 数字を引くのに要るもの。画面に渡す Screen の一部 */
export type Counted = {
  branch: string;
  /** 「直近」の長さ（時間）ごとの数字 */
  numbers: Readonly<Record<string, Readonly<Record<MetricId, Numbers>>>>;
};

export function compare(from: Counted, metric: Metric, hours: number, limits: Limits): Compared {
  const { last, prev } = from.numbers[hours]?.[metric.id] ?? {
    last: { value: null, count: 0 },
    prev: { value: null, count: 0 },
  };
  const { kind, unit, counter, better, least } = metric;
  const finding = change(
    {
      label: titleOf(metric, from.branch),
      kind,
      unit,
      counter,
      last,
      prev,
      ratio: ratioOf(metric.id, limits),
      ...(better === undefined ? {} : { better }),
      ...(least === undefined ? {} : { least }),
    },
    spanName(hours),
    limits,
  );
  let size = 0;
  if (last.value !== null && prev.value !== null) {
    const [low, high] = [Math.min(last.value, prev.value), Math.max(last.value, prev.value)];
    size =
      kind === 'percent'
        ? (high - low) / limits.points
        : Math.log(Math.max(high, 0.1) / Math.max(low, 0.1)) / Math.log(ratioOf(metric.id, limits));
  }
  return { metric, last, prev, finding, size };
}

const ORDER: Record<Finding['tone'], number> = { bad: 0, good: 1, neutral: 2, thin: 3 };
/** 悪くなったものから、変化の大きい順。変わらなかったものは後ろ */
export const compareAll = (from: Counted, hours: number, limits: Limits): Compared[] =>
  METRICS.map((metric) => compare(from, metric, hours, limits)).toSorted(
    (a, b) =>
      (a.finding === null ? 9 : ORDER[a.finding.tone]) -
        (b.finding === null ? 9 : ORDER[b.finding.tone]) || b.size - a.size,
  );

export function clock(at: number, tz: number): string {
  const local = new Date(at + tz * HOUR);
  return `${local.getUTCHours()}:${String(local.getUTCMinutes()).padStart(2, '0')}`;
}
export function date(at: number, tz: number): string {
  const day = new Date(at + tz * HOUR);
  return `${day.getUTCMonth() + 1}/${day.getUTCDate()}（${'日月火水木金土'[day.getUTCDay()]}）`;
}
export const dayOf = (at: number, tz: number): number => Math.floor((at + tz * HOUR) / DAY);
