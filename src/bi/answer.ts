/** 問い合わせに答える。表の行を期間と条件で絞り、分けて、数える。 */
import { median, percent, quantile, round1, sum } from '../math.ts';
import { DAY, floor, short } from '../time.ts';
import type { Term } from '../view/term.ts';
import type { Filter, Measure, Query } from './query.ts';
import { type Column, placeOf, type Table, type Value } from './table.ts';

export type Answer = {
  unit: string;
  /** 何ごとに分けたか。分けていなければ null */
  by: Column | null;
  /** rest は、あふれた組をまとめたもの */
  groups: { value: Value; label: string; rest?: true }[];
  /** split が無ければ 1 本。rows は、groups ごとの、元の表の行の番号。中の行まで見るのに使う */
  series: {
    label: string;
    values: (number | null)[];
    rows: number[][];
    /** 系列で単位が違うとき */
    unit?: string;
    /** その前の期間の系列 */
    before?: true;
  }[];
};

const LIMIT = 20;
/** 色を分ける数。残りは「ほか」にまとめる */
const SPLITS = 7;

function labelOf(value: Value, column: Column, tz: number): string {
  if (value === null || value === '') return 'なし';
  if (typeof value === 'boolean') return value ? 'はい' : 'いいえ';
  if (column.type === 'time') return short(Number(value), 'day', tz);
  return typeof value === 'number' ? value.toLocaleString('ja-JP') : value;
}

function passes(value: Value, { is, value: wanted }: Filter): boolean {
  if (is === 'eq') return value === wanted;
  if (is === 'not') return value !== wanted;
  if (is === 'has')
    return String(value ?? '')
      .toLowerCase()
      .includes(String(wanted).toLowerCase());
  if (value === null || wanted === null) return false;
  return is === 'over' ? value >= wanted : value <= wanted;
}

function measured({ how }: Measure, values: readonly Value[], count: number): number | null {
  if (how === 'count') return count;
  if (how === 'share') {
    const known = values.filter((value) => typeof value === 'boolean');
    return percent(known.filter(Boolean).length, known.length);
  }
  const numbers = values.filter((value) => typeof value === 'number');
  if (numbers.length === 0) return null;
  const ways = {
    sum: () => sum(numbers),
    mean: () => sum(numbers) / numbers.length,
    median: () => median(numbers),
    p75: () => quantile(numbers, 0.75),
    p90: () => quantile(numbers, 0.9),
    min: () => numbers.reduce((a, b) => Math.min(a, b)),
    max: () => numbers.reduce((a, b) => Math.max(a, b)),
  };
  return round1(ways[how]());
}

/** どの期間で、どこまでを数えるか */
export type Asking = {
  term: Term;
  tz: number;
  /** まとめで、このリポジトリの行だけを数える */
  repo?: string;
  /** ボード全体の絞り込み。その列が無い表には効かない */
  filters?: readonly Filter[];
};

/** 無い表や列を指していれば、何が無いかを文にして投げる */
export function answer(
  tables: readonly Table[],
  { table: id, measure, by, split, filters = [], limit = LIMIT }: Query,
  { term, tz, repo, filters: shared = [] }: Asking,
): Answer {
  const table = tables.find((one) => one.id === id);
  if (table === undefined) throw new Error(`「${id}」という表は、いまのレポートに無い`);
  const find = (name: string): { at: number; column: Column } => {
    const at = placeOf(table, name);
    const column = table.columns[at];
    if (column === undefined) throw new Error(`「${table.title}」に「${name}」という列は無い`);
    return { at, column };
  };
  const cell = (row: number, at: number): Value => table.rows[row]?.[at] ?? null;
  const time = table.time === undefined ? null : find(table.time);
  const all: readonly Filter[] = [
    ...filters,
    ...shared.filter(({ column }) => placeOf(table, column) !== -1),
    ...(repo === undefined ? [] : [{ column: 'repo', is: 'eq', value: repo } as const]),
  ];
  const tests = all.map((filter) => ({ filter, at: find(filter.column).at }));
  const [from, to] = term.last;
  const rows = table.rows.flatMap((row, i) => {
    const at = time === null ? null : row[time.at];
    if (time !== null && !(typeof at === 'number' && at >= from && at < to)) return [];
    return tests.every((test) => passes(row[test.at] ?? null, test.filter)) ? [i] : [];
  });

  const target = measure.column === undefined ? null : find(measure.column);
  const count = (list: readonly number[]): number | null =>
    measured(measure, target === null ? [] : list.map((row) => cell(row, target.at)), list.length);

  const grouped = ((): {
    column: Column | null;
    groups: { value: Value; label: string; rows: number[] }[];
  } => {
    if (by === undefined) return { column: null, groups: [{ value: null, label: '', rows }] };
    const { at, column } = find(by);
    if (time !== null && at === time.at) {
      // 棒は、ページのほかのグラフと同じ区切りにする
      const spans = term.bars.filter(([start]) => start >= from && start < to);
      const fine = spans.some(([start, end]) => end - start < DAY);
      return {
        column,
        groups: spans.map(([start, end]) => ({
          value: start,
          label: short(start, fine ? 'hour' : 'day', tz),
          rows: rows.filter((row) => {
            const value = Number(cell(row, at));
            return value >= start && value < end;
          }),
        })),
      };
    }
    const byDay = column.type === 'time';
    const groups = [
      ...Map.groupBy(rows, (row) => {
        const value = cell(row, at);
        return byDay && typeof value === 'number' ? floor(value, 'day', tz) : value;
      }),
    ].map(([value, own]) => ({ value, label: labelOf(value, column, tz), rows: own }));
    return {
      column,
      groups: byDay
        ? groups.toSorted((a, b) => Number(a.value) - Number(b.value))
        : groups.toSorted((a, b) => (count(b.rows) ?? -1) - (count(a.rows) ?? -1)).slice(0, limit),
    };
  })();

  const groups = grouped.groups.map(({ value, label }) => ({ value, label }));
  const seriesOf = (label: string, has: (row: number) => boolean): Answer['series'][number] => {
    const own = grouped.groups.map((group) => group.rows.filter((row) => has(row)));
    return { label, values: own.map(count), rows: own };
  };
  const series = ((): Answer['series'] => {
    if (split === undefined) return [seriesOf(table.title, () => true)];
    const { at, column } = find(split);
    const sizes = [...Map.groupBy(rows, (row) => cell(row, at))]
      .toSorted(([, a], [, b]) => b.length - a.length)
      .map(([value]) => value);
    const named = sizes.length > SPLITS + 1 ? sizes.slice(0, SPLITS) : sizes;
    return [
      ...named.map((value) =>
        seriesOf(labelOf(value, column, tz), (row) => cell(row, at) === value),
      ),
      ...(named.length === sizes.length
        ? []
        : [seriesOf('ほか', (row) => !named.includes(cell(row, at)))]),
    ];
  })();
  const unit = { count: '件', share: '%' };
  return {
    unit:
      measure.how === 'count' || measure.how === 'share'
        ? unit[measure.how]
        : (target?.column.unit ?? ''),
    by: grouped.column,
    groups,
    series,
  };
}
