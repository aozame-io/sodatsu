/** 分ける列の値から、組を作る。 */
import { inside, type Span } from '../period.ts';
import { DAY, floor, HOUR, short, stamp } from '../time.ts';
import type { Group } from './answer.ts';
import { hourOf, WEEKDAYS, weekdayOf } from './functions.ts';
import type { Every, Query } from './query.ts';
import type { Column, Value } from './table.ts';

/** 組の並び。値から何番目かを引く */
export type Grouping = {
  groups: Group[];
  placeOf: (value: Value) => number | undefined;
  /** 並びに意味があり、大きさでは並べ替えないもの */
  ordered: boolean;
};
/** 刻みを細かくしすぎて、画面が固まらないように */
const MOST_STEPS = 400;
/** 整数の広がりがここまでなら、区切らずに 1 つずつ並べる */
const MOST_WHOLE = 12;
const NONE = 'なし';

const plain = (value: number): string =>
  value.toLocaleString('ja-JP', { maximumFractionDigits: 3 });
export function labelOf(value: Value, { type, unit }: Column, tz: number): string {
  if (value === null || value === '') return NONE;
  if (typeof value === 'boolean') return value ? 'はい' : 'いいえ';
  if (typeof value === 'string') return value;
  return type === 'time'
    ? stamp(value, tz).slice(0, 16).replaceAll('-', '/').replace('T', ' ')
    : `${plain(value)}${unit ?? ''}`;
}

const listed = (groups: Group[], ordered: boolean, keyOf = (value: Value) => value): Grouping => {
  const places = new Map(groups.map(({ value }, i) => [value, i]));
  return { groups, ordered, placeOf: (value) => places.get(keyOf(value)) };
};

function monthOf(at: number, tz: number, add = 0): number {
  const local = new Date(at + tz * HOUR);
  return Date.UTC(local.getUTCFullYear(), local.getUTCMonth() + add) - tz * HOUR;
}
type Step = Exclude<Every, 'weekday' | 'clock'>;
const stepStart = (at: number, every: Step, tz: number): number =>
  every === 'month' ? monthOf(at, tz) : floor(at, every, tz);
const NEXT: Record<Step, (at: number, tz: number) => number> = {
  hour: (at) => at + HOUR,
  day: (at) => at + DAY,
  week: (at) => at + 7 * DAY,
  month: (at, tz) => monthOf(at, tz, 1),
};
const COARSER: Record<Step, Step> = { hour: 'day', day: 'week', week: 'month', month: 'month' };
const LENGTH: Record<Step, number> = { hour: HOUR, day: DAY, week: 7 * DAY, month: 30 * DAY };

/** 期間の長さに合う刻み */
function everyFor([from, to]: Span): Step {
  const days = (to - from) / DAY;
  if (days <= 2) return 'hour';
  if (days <= 31) return 'day';
  return days <= 190 ? 'week' : 'month';
}

/** ページで選んだ期間と、ほかのグラフと同じ棒の区切り */
type Range = { span: Span; bars: readonly Span[] };

function byTime(times: readonly number[], every: Every | undefined, tz: number, range?: Range) {
  if (every === 'weekday')
    return listed(
      WEEKDAYS.map((label, value) => ({ value, label })),
      true,
      (at) => (typeof at === 'number' ? weekdayOf(at, tz) : null),
    );
  if (every === 'clock')
    return listed(
      Array.from({ length: 24 }, (_, value) => ({ value, label: `${value}時` })),
      true,
      (at) => (typeof at === 'number' ? hourOf(at, tz) : null),
    );
  if (every === undefined && range !== undefined) return byBars(range, tz);
  // 期間があれば、何も無かった所も 0 で並べる。期間は (from, to] なので、始まりちょうどは入らない
  const [from, to] = range?.span ?? [
    times.reduce((a, b) => Math.min(a, b), Infinity) - 1,
    times.reduce((a, b) => Math.max(a, b), -Infinity),
  ];
  if (!(from < to)) return listed([], true);
  const step = fitting(every ?? everyFor([from, to]), to - from);
  const starts: number[] = [];
  let at = stepStart(from + 1, step, tz);
  // oxlint-disable-next-line no-restricted-syntax -- 月は長さが違うので、1 つずつ進める
  while (at <= to) {
    starts.push(at);
    at = NEXT[step](at, tz);
  }
  return listed(
    starts.map((value) => ({
      value,
      to: NEXT[step](value, tz),
      label: stepLabel(value, step, tz),
    })),
    true,
    (value) => (typeof value === 'number' ? stepStart(value, step, tz) : null),
  );
}
/** 刻みを選んでいなければ、ページのほかのグラフと同じ区切りにする */
function byBars({ span: [from, to], bars }: Range, tz: number): Grouping {
  const spans = bars.filter(([start]) => start >= from && start < to);
  const isFine = spans.some(([start, end]) => end - start < DAY);
  return {
    groups: spans.map(([value, end]) => ({
      value,
      to: end,
      label: short(value, isFine ? 'hour' : 'day', tz),
    })),
    ordered: true,
    placeOf: (at) => {
      const place = spans.findIndex((bar) => typeof at === 'number' && inside(at, bar));
      return place === -1 ? undefined : place;
    },
  };
}
/** 刻みが細かすぎたら、並べきれる粗さにする */
const fitting = (step: Step, length: number): Step =>
  length / LENGTH[step] > MOST_STEPS && step !== 'month' ? fitting(COARSER[step], length) : step;
function stepLabel(at: number, step: Step, tz: number): string {
  if (step === 'month') {
    const [year, month] = stamp(at, tz).split('-');
    return `${year}/${Number(month)}`;
  }
  return short(at, step, tz);
}

/** 1、2、5 に 10 を掛けていった数のうち、10 本ほどに分けられる幅 */
function niceStep(width: number): number {
  const rough = width / 10;
  const base = 10 ** Math.floor(Math.log10(rough));
  return ([1, 2, 5, 10].find((n) => n * base >= rough) ?? 10) * base;
}
function byNumber(all: readonly number[], given: number | undefined, unit = ''): Grouping {
  const values = [...new Set(all)].toSorted((a, b) => a - b);
  const [min, max] = [values[0], values.at(-1)];
  if (min === undefined || max === undefined) return listed([], true);
  if (given === undefined && max - min <= MOST_WHOLE && values.every(Number.isInteger))
    return listed(
      values.map((value) => ({ value, label: `${plain(value)}${unit}` })),
      true,
    );
  const asked = given ?? niceStep(max - min || 1);
  const step = (max - min) / asked > MOST_STEPS ? niceStep(max - min) : asked;
  const place = (value: number): number => Math.floor(value / step + 1e-9);
  const first = place(min);
  const groups = Array.from({ length: place(max) - first + 1 }, (_, i) => {
    const from = Number(((first + i) * step).toPrecision(12));
    const to = Number(((first + i + 1) * step).toPrecision(12));
    return { value: from, to, label: `${plain(from)}〜${plain(to)}${unit}` };
  });
  return {
    groups,
    ordered: true,
    placeOf: (value) => (typeof value === 'number' ? place(value) - first : undefined),
  };
}

/** values は、期間に合った行の、分ける列の値 */
export function groupingOf(
  column: Column,
  values: readonly Value[],
  { every, step }: Pick<Query, 'every' | 'step'>,
  tz: number,
  range?: Range,
): Grouping {
  const digits = values.filter((value) => typeof value === 'number');
  if (column.type === 'time') return withNone(byTime(digits, every, tz, range), values);
  if (column.type === 'number') return withNone(byNumber(digits, step, column.unit), values);
  return listed(
    [...new Set(values)].map((value) => ({ value, label: labelOf(value, column, tz) })),
    false,
  );
}
/** 値の無い行も落とさず、最後の組にする */
function withNone({ groups, placeOf, ordered }: Grouping, values: readonly Value[]): Grouping {
  if (!values.includes(null)) return { groups, placeOf, ordered };
  return {
    groups: [...groups, { value: null, label: NONE }],
    ordered,
    placeOf: (value) => (value === null ? groups.length : placeOf(value)),
  };
}
