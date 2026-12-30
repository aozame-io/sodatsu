/** 答えを、描く前に整える。並べ替え、上から何個、移動平均、傾き、合計。元の答えは変えない。 */
import { numbers, sum } from '../math.ts';
import { amountText, lengthText } from '../units.ts';
import type { Answer } from './answer.ts';

/** 数え方のうち、ここで見るところ */
export type Counted = {
  measure: { how: string; column?: string };
  /** 2 つ目からの数える項目 */
  more?: readonly { how: string }[];
  after?: string;
  order?: string;
  limit?: number;
};
/** 足して意味がある数字か。中央値や割合は、足しても全体の数字にならない */
export const canAdd = ({ measure, more = [], after }: Counted): boolean =>
  [measure, ...more].every(({ how }) => how === 'count' || how === 'sum') &&
  // 違うものを数えた系列どうしや、累計したものも、足すと重なる
  more.length === 0 &&
  (after === undefined || after === 'part');

const isBefore = (one: { label: string; before?: true }): boolean => one.before === true;
/** その前の期間の系列を、別の答えに分ける */
export function apart(answer: Answer): { now: Answer; before: Answer | undefined } {
  const before = answer.series.filter(isBefore);
  return before.length === 0
    ? { now: answer, before: undefined }
    : {
        now: { ...answer, series: answer.series.filter((one) => !isBefore(one)) },
        before: { ...answer, series: before },
      };
}

export const isTime = ({ by }: Answer): boolean => by?.type === 'time';

export const REST = 'そのほか';
const isRest = (group: { label: string; rest?: true } | undefined): boolean => group?.rest === true;
const at = <T>(list: readonly T[], order: readonly number[]): T[] =>
  order.flatMap((i) => {
    const found = list[i];
    return found === undefined ? [] : [found];
  });

/** 分け方が 2 つあるときの、1 つのまとまりの大きさ。足せない数字では、いちばん大きいもので比べる */
const sizeOf = (answer: Answer, i: number, adds: boolean): number => {
  const values = numbers(
    answer.series.filter((one) => !isBefore(one)).map(({ values: all }) => all[i] ?? null),
  );
  if (values.length === 0) return Number.NEGATIVE_INFINITY;
  return adds ? sum(values) : values.reduce((a, b) => Math.max(a, b), Number.NEGATIVE_INFINITY);
};

/** 並べ替えて、上から何個かにする。時間で分けたものは、順番に意味があるので変えない */
export function arranged(
  answer: Answer,
  { order, top = answer.groups.length }: { order?: 'large' | undefined; top?: number | undefined },
  adds: boolean,
): Answer {
  if (isTime(answer)) return answer;
  const all = answer.groups.map((_, i) => i);
  const sorted =
    order === undefined
      ? all
      : all.toSorted((a, b) => {
          const [p, q] = [isRest(answer.groups[a]), isRest(answer.groups[b])];
          if (p !== q) return p ? 1 : -1;
          const [x, y] = [sizeOf(answer, a, adds), sizeOf(answer, b, adds)];
          // 数字が無いものと、残りをまとめたものは後ろ
          return x === y ? a - b : y - x;
        });
  const [kept, left] = [sorted.slice(0, top), sorted.slice(top)];
  const rest = left.length > 0 && adds;
  return {
    ...answer,
    groups: [
      ...at(answer.groups, kept),
      ...(rest ? [{ value: null, label: REST, rest: true as const }] : []),
    ],
    series: answer.series.map((one) => ({
      ...one,
      values: [
        ...kept.map((i) => one.values[i] ?? null),
        ...(rest ? [sum(numbers(left.map((i) => one.values[i] ?? null)))] : []),
      ],
      rows: [
        ...kept.map((i) => one.rows[i] ?? []),
        ...(rest ? [left.flatMap((i) => one.rows[i] ?? [])] : []),
      ],
    })),
  };
}

/** 自分を入れて、前の size 個の平均。size 個そろうまでは空ける */
export const averageOf = (values: readonly (number | null)[], size: number): (number | null)[] =>
  values.map((_, i) => {
    if (i + 1 < size) return null;
    const near = numbers(values.slice(i + 1 - size, i + 1));
    return near.length === 0 ? null : sum(near) / near.length;
  });

export type Change = { label: string; value: number };
/** 増減は、これより多いと、どれが効いたのか読めない */
const CHANGE_LIMIT = 10;
/** 組ごとの増減を、大きいものから。あふれた分は 1 つにまとめて、全部足すと全体の増減になるようにする */
export function changesOf(
  groups: Answer['groups'],
  now: readonly (number | null)[],
  before: readonly (number | null)[],
): Change[] {
  const all = groups
    .map(({ label, rest }, i) => ({ label, rest, value: (now[i] ?? 0) - (before[i] ?? 0) }))
    .filter(({ value }) => value !== 0)
    .toSorted((a, b) => Math.abs(b.value) - Math.abs(a.value));
  const named = all.filter(({ rest }) => rest !== true);
  const [shown, left] =
    all.length <= CHANGE_LIMIT
      ? [named, all.filter(({ rest }) => rest === true)]
      : [
          named.slice(0, CHANGE_LIMIT - 1),
          [...named.slice(CHANGE_LIMIT - 1), ...all.filter(({ rest }) => rest === true)],
        ];
  return [
    ...shown.map(({ label, value }) => ({ label, value })),
    ...(left.length === 0 ? [] : [{ label: REST, value: sum(left.map(({ value }) => value)) }]),
  ];
}

/** 点が少ないと、傾きは 1 つの点で変わる */
const TREND_LEAST = 5;
/** まっすぐな線を当てはめる（最小二乗法） */
export function trendOf(values: readonly (number | null)[]): (number | null)[] | null {
  const points = values.flatMap((y, x) => (y === null ? [] : [{ x, y }]));
  if (points.length < TREND_LEAST) return null;
  const mx = sum(points.map(({ x }) => x)) / points.length;
  const my = sum(points.map(({ y }) => y)) / points.length;
  const slope =
    sum(points.map(({ x, y }) => (x - mx) * (y - my))) / sum(points.map(({ x }) => (x - mx) ** 2));
  return values.map((_, x) => my + slope * (x - mx));
}

/** 答えを 1 つの数字にする。足せるなら合計、時間で分けた足せない数字なら、いちばん新しいもの */
export function headline(
  answer: Answer,
  adds: boolean,
): { value: number | null; from: 'all' | 'sum' | 'last' | 'many' } {
  const all = answer.series.flatMap(({ values }) => values);
  if (all.length <= 1) return { value: all[0] ?? null, from: 'all' };
  const known = numbers(all);
  if (adds) return { value: known.length === 0 ? null : sum(known), from: 'sum' };
  const [only] = answer.series;
  if (isTime(answer) && answer.series.length === 1 && only !== undefined)
    return { value: only.values.findLast((value) => value !== null) ?? null, from: 'last' };
  return { value: null, from: 'many' };
}

/** 数字の書き方。単位と小数のけたは、どの見せ方でも同じにする */
export function writerOf({ unit }: Pick<Answer, 'unit'>, digits = 1): (value: number) => string {
  const scale = 10 ** digits;
  return (value) => {
    // 長さは「4時間11分」のように書くので、けたを決めない
    if (unit === '分') return value < 0 ? `-${lengthText(-value)}` : lengthText(value);
    return amountText(Math.round(value * scale) / scale, unit);
  };
}

const SERIES_LIMIT = 8;
/** 色は 8 つまでしか見分けられない。多いときは大きい 7 つを残し、足せる数字なら残りをまとめる */
export function fewSeries(answer: Answer, adds: boolean): Answer {
  if (answer.series.length <= SERIES_LIMIT) return answer;
  const sizes = answer.series.map(({ values }) => sum(numbers(values).map(Math.abs)));
  const order = sizes.map((_, i) => i).toSorted((a, b) => (sizes[b] ?? 0) - (sizes[a] ?? 0));
  const kept = new Set(order.slice(0, adds ? SERIES_LIMIT - 1 : SERIES_LIMIT));
  const shown = answer.series.filter((_, i) => kept.has(i));
  if (!adds) return { ...answer, series: shown };
  const left = answer.series.filter((_, i) => !kept.has(i));
  return {
    ...answer,
    series: [
      ...shown,
      {
        label: REST,
        values: answer.groups.map((_, i) => {
          const values = numbers(left.map((one) => one.values[i] ?? null));
          return values.length === 0 ? null : sum(values);
        }),
        rows: answer.groups.map((_, i) => left.flatMap((one) => one.rows[i] ?? [])),
      },
    ],
  };
}

/** 前の期間を、右端をそろえて重ねる。区切りの数は、期間の始まりの時刻で 1 つ変わることがある */
export const beside = (values: readonly (number | null)[], length: number): (number | null)[] =>
  Array.from({ length }, (_, i) => values[values.length - length + i] ?? null);

const known = (values: readonly (number | null)[], i: number): boolean =>
  typeof values[i] === 'number';
/**
 * 線で結ぶ所の番号。何日かおきに数えた数字は、そのまま並べると、となりが空いて線にならない。
 * そういう点があるときだけ、どの系列にも数字の無い所を、最初と最後の点の間から抜く。
 */
export function linked(lists: readonly (readonly (number | null)[])[], length: number): number[] {
  const all = Array.from({ length }, (_, i) => i);
  const some = all.map((i) => lists.some((values) => known(values, i)));
  const [first, last] = [some.indexOf(true), some.lastIndexOf(true)];
  const alone = all.some(
    (i) =>
      first !== last &&
      lists.some((values) => known(values, i) && !known(values, i - 1) && !known(values, i + 1)),
  );
  return alone ? all.filter((i) => some[i] === true || i < first || i > last) : all;
}

/** 1 つの所の、元の行。同じ行は 1 回だけ */
export const rowsAt = ({ series }: Answer, i: number): number[] => [
  ...new Set(series.flatMap(({ rows }) => rows[i] ?? [])),
];

/**
 * 長さ（分）のグラフで、1 目盛りを何分にするか。目盛りが 1 時間、2 時間や 1 日、2 日と切りよく並ぶ大きさにして渡す。
 * ほかの単位は、そのまま。
 */
export function stepOf(unit: string, values: readonly (number | null)[]): number {
  if (unit !== '分') return 1;
  const most = numbers(values).reduce((a, b) => Math.max(a, Math.abs(b)), 0);
  if (most >= 4 * 1440) return 1440;
  return most >= 120 ? 60 : 1;
}
