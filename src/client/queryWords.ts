/** 問い合わせを作る画面の言葉と、選べるもの。 */
import { suits } from '../bi/measure.ts';
import { prepare } from '../bi/prepare.ts';
import {
  type After,
  type Every,
  type Filter,
  type How,
  HOWS,
  type Measure,
  type Query,
} from '../bi/query.ts';
import type { Column, Table, Value } from '../bi/table.ts';
import { messageOf } from '../errors.ts';

export const EVERY_NAMES: Record<Every, string> = {
  hour: '1 時間ごと',
  day: '1 日ごと',
  week: '1 週間ごと',
  month: '1 か月ごと',
  weekday: '曜日で重ねる',
  clock: '時刻で重ねる（0〜23時）',
};
export const AFTER_NAMES: Record<After, string> = {
  part: '全部に占める割合にする',
  running: '足していく（累計）',
  moving: '3 つ分の平均でならす',
  change: '1 つ前との差にする',
};
type Compare = Filter['is'];
const COMPARE_NAMES: Record<Compare, string> = {
  in: 'どれか',
  eq: '同じ',
  not: '違う',
  has: '含む',
  lacks: '含まない',
  over: '以上',
  under: '以下',
  empty: '空',
  filled: '空でない',
};
const ABLE: Record<Column['type'], readonly Compare[]> = {
  text: ['in', 'not', 'has', 'lacks', 'empty', 'filled'],
  number: ['over', 'under', 'eq', 'not', 'empty', 'filled'],
  time: ['over', 'under', 'empty', 'filled'],
  flag: ['eq', 'empty', 'filled'],
};
/** その列で選べる比べ方。設定ファイルで書いた、いつもは並べないものも残す */
export const comparesFor = (type: Column['type'], now: Compare): { id: Compare; title: string }[] =>
  [...new Set([...ABLE[type], now])].map((id) => ({
    id,
    title: type === 'time' && id === 'over' ? 'から' : COMPARE_NAMES[id],
  }));

/** 列を選んだときの、最初の条件 */
export function firstFilter({ id, type }: Column, values: readonly Value[]): Filter {
  if (type === 'text') return { column: id, is: 'in', value: values.slice(0, 1) };
  if (type === 'flag') return { column: id, is: 'eq', value: true };
  const numbers = values.filter((value) => typeof value === 'number');
  return {
    column: id,
    is: 'over',
    value: numbers.reduce((a, b) => Math.min(a, b), numbers[0] ?? 0),
  };
}

/** その集計で数えられる列 */
export const columnsFor = (how: How, columns: readonly Column[]): Column[] =>
  columns.filter(({ type }) => suits(how, type));
/** 列が 1 つも無い集計は並べない */
export const howsFor = (columns: readonly Column[]): How[] =>
  HOWS.filter((how) => how === 'count' || columnsFor(how, columns).length > 0);
export function withHow(measure: Measure, how: How, columns: readonly Column[]): Measure {
  if (how === 'count') return { how };
  const able = columnsFor(how, columns);
  const column = able.find(({ id }) => id === measure.column) ?? able[0];
  return column === undefined ? { how: 'count' } : { how, column: column.id };
}

/** 問い合わせの一部を変える。undefined を渡したものは、省いた形に戻る */
export type QueryChange = { [K in keyof Query]?: Query[K] | undefined };
export function changed(query: Query, part: QueryChange): Query {
  const { table = query.table, measure = query.measure, ...rest } = { ...query, ...part };
  return {
    table,
    measure,
    ...(Object.fromEntries(
      Object.entries(rest).filter(([, value]) => value !== undefined),
    ) as Partial<Query>),
  };
}

/** 結びつけと計算の項目を足した表。間違いがあれば、その手前までの表と、訳 */
export function readyTable(
  tables: readonly Table[],
  query: Query,
  tz: number,
): { table: Table | null; error: string | null } {
  try {
    return { table: prepare(tables, query, tz).table, error: null };
  } catch (error) {
    const { fields = [], ...rest } = query;
    const fewer: Query | null =
      fields.length > 0
        ? { ...rest, fields: fields.slice(0, -1) }
        : rest.join === undefined
          ? null
          : changed(query, { join: undefined });
    return {
      table: fewer === null ? null : readyTable(tables, fewer, tz).table,
      error: messageOf(error),
    };
  }
}

/** その列にある値。多い順 */
export function valuesIn({ columns, rows }: Table, id: string): { value: Value; count: number }[] {
  const at = columns.findIndex((column) => column.id === id);
  const counts = new Map<Value, number>();
  rows.forEach((row) => {
    const value = row[at] ?? null;
    counts.set(value, (counts.get(value) ?? 0) + 1);
  });
  return [...counts]
    .map(([value, count]) => ({ value, count }))
    .toSorted((a, b) => b.count - a.count);
}
