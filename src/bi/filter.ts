/** 行を絞る。 */
import type { Filter } from './query.ts';
import type { Column, Table, Value } from './table.ts';

const lower = (value: Value): string => String(value ?? '').toLowerCase();

function passes(cell: Value, filter: Filter): boolean {
  if (filter.is === 'empty') return cell === null;
  if (filter.is === 'filled') return cell !== null;
  // まだ 1 つも選んでいない一覧では、絞らない
  if (filter.is === 'in') return filter.value.length === 0 || filter.value.includes(cell);
  const { is, value } = filter;
  if (is === 'eq') return cell === value;
  if (is === 'not') return cell !== value;
  if (is === 'has') return cell !== null && lower(cell).includes(lower(value));
  if (is === 'lacks') return !lower(cell).includes(lower(value));
  if (typeof cell !== 'number' || typeof value !== 'number') return false;
  return is === 'over' ? cell >= value : cell <= value;
}

/** 全部に合う行だけを残す関数。無い列で絞ろうとしたら、黙って通さずに投げる */
export function passerOf(
  { columns, title }: Table,
  filters: readonly Filter[],
): (row: readonly Value[]) => boolean {
  const tests = filters.map((filter) => {
    const index = columns.findIndex(({ id }) => id === filter.column);
    if (index === -1) throw new Error(`「${title}」に「${filter.column}」という列は無い`);
    return { filter, index };
  });
  return (row) => tests.every(({ filter, index }) => passes(row[index] ?? null, filter));
}

/** 条件を足す。同じ列の前の条件は、新しいほうに替える */
export const narrowed = (filters: readonly Filter[], more: readonly Filter[]): Filter[] => [
  ...filters.filter(({ column }) => !more.some((one) => one.column === column)),
  ...more,
];
const fits = ({ type }: Column, value: Value): boolean =>
  value === null ||
  typeof value === (type === 'text' ? 'string' : type === 'flag' ? 'boolean' : 'number');
/** ボード全体の絞り込みのうち、この表に効くもの。同じ id で同じ種類の列があるときだけ効く */
export const filtersFor = ({ columns }: Table, filters: readonly Filter[]): Filter[] =>
  filters.filter((filter) => {
    const column = columns.find(({ id }) => id === filter.column);
    if (column === undefined) return false;
    if (filter.is === 'empty' || filter.is === 'filled') return true;
    if (filter.is === 'in') return filter.value.every((value) => fits(column, value));
    return fits(column, filter.value ?? null);
  });
