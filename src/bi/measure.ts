/** 行のまとまりから、1 つの数を出す。 */
import { numbers, percent, quantile, round1, roundHours, sum } from '../math.ts';
import type { How, Measure } from './query.ts';
import type { Column, Value } from './table.ts';

/** 1 行ごとに、同じ元の行なら同じ番号。結びつけで増えた行を、二重に数えないため */
type Same = (row: number) => number;
export type Meter = {
  title: string;
  unit: string;
  /** 0 件なら 0 と言えるもの。中央値などは、0 件では値が無い */
  empty: 0 | null;
  of: (rows: readonly number[]) => number | null;
};

export const HOW_NAMES: Record<How, string> = {
  count: '件数',
  share: '割合',
  sum: '合計',
  mean: '平均',
  median: '中央値',
  p75: '75% が収まる値',
  p90: '90% が収まる値',
  min: '最小',
  max: '最大',
  distinct: '種類の数',
};
/** その集計を使える列か */
export function suits(how: How, type: Column['type']): boolean {
  if (how === 'share') return type === 'flag';
  return how === 'distinct' || type === 'number';
}

const MATHS: Record<
  Exclude<How, 'count' | 'share' | 'distinct'>,
  (all: number[]) => number | null
> = {
  sum,
  mean: (all) => (all.length === 0 ? null : sum(all) / all.length),
  median: (all) => quantile(all, 0.5),
  p75: (all) => quantile(all, 0.75),
  p90: (all) => quantile(all, 0.9),
  min: (all) => all.reduce<number | null>((a, b) => (a === null || b < a ? b : a), null),
  max: (all) => all.reduce<number | null>((a, b) => (a === null || b > a ? b : a), null),
};

export function meterOf(
  { how, column: id, title }: Measure,
  columns: readonly Column[],
  cell: (row: number, column: number) => Value,
  /** 列の番号から、同じものと見る行を決める。-1 は行そのもの */
  sameFor: (column: number) => Same,
): Meter {
  if (how === 'count') {
    const same = sameFor(-1);
    return {
      title: title ?? HOW_NAMES.count,
      unit: '件',
      empty: 0,
      of: (rows) => new Set(rows.map(same)).size,
    };
  }
  const index = columns.findIndex((one) => one.id === id);
  const column = columns[index];
  if (column === undefined)
    throw new Error(
      id === undefined ? `${HOW_NAMES[how]}には、数える列が要る` : `「${id}」という列は無い`,
    );
  if (!suits(how, column.type))
    throw new Error(`「${column.title}」の列では、${HOW_NAMES[how]}を出せない`);
  const same = sameFor(index);
  const once = (rows: readonly number[]): Value[] => [
    ...new Map(rows.map((row) => [same(row), cell(row, index)])).values(),
  ];
  const base = { title: title ?? `${column.title}の${HOW_NAMES[how]}` };
  if (how === 'distinct')
    return {
      ...base,
      unit: '種類',
      empty: 0,
      of: (rows) => new Set(once(rows).filter((value) => value !== null)).size,
    };
  if (how === 'share')
    return {
      ...base,
      title: title ?? `${column.title}の割合`,
      unit: '%',
      empty: null,
      of: (rows) => {
        const known = once(rows).filter((value) => value !== null);
        return percent(known.filter((value) => value === true).length, known.length);
      },
    };
  const round = column.unit === '時間' ? roundHours : round1;
  return {
    ...base,
    unit: column.unit ?? '',
    empty: how === 'sum' ? 0 : null,
    of: (rows) =>
      round(
        MATHS[how](numbers(once(rows).map((value) => (typeof value === 'number' ? value : null)))),
      ),
  };
}
