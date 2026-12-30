/**
 * 行の多い表。並べ替えと絞り込みは、出していない行も入れた全部にかける。
 * 部品に任せると、いま出ている分だけになる。
 */
import {
  type Column,
  DataTable,
  Empty,
  type Filters,
  filterRows,
  type Sort,
  sortRows,
} from '@najimu/ui/preact';
import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';

/** パネルが長くなりすぎないように、はじめは少しだけ出す */
const FIRST = 12;
const MORE = 50;

type Props<Row extends { id: string }> = {
  label: string;
  columns: readonly (Omit<Column<Row>, 'total'> & {
    /** 絞ったあとの全部の行から出す、いちばん下の行 */
    sum?: ((rows: readonly Row[]) => ComponentChildren) | undefined;
  })[];
  rows: readonly Row[];
  first?: Sort | undefined;
};
export function SheetTable<Row extends { id: string }>({
  label,
  columns,
  rows,
  first,
}: Props<Row>) {
  const [sort, setSort] = useState<Sort | null>(first ?? null);
  const [filters, setFilters] = useState<Filters>({});
  const [shown, setShown] = useState(FIRST);
  const all = sortRows(filterRows(rows, columns, filters), columns, sort, 'ja');
  return (
    <DataTable
      label={label}
      columns={columns.map(({ sum, ...column }) => ({
        ...column,
        ...(sum === undefined ? {} : { total: () => sum(all) }),
      }))}
      rows={all.slice(0, shown)}
      sort={sort}
      onSort={setSort}
      filters={filters}
      onFilter={(next) => {
        setFilters(next);
        setShown(FIRST);
      }}
      more="button"
      onLoadMore={all.length > shown ? () => setShown(shown + MORE) : undefined}
      noMore={all.length > FIRST ? `全部で ${all.length.toLocaleString('ja-JP')} 行` : undefined}
      empty={<Empty title="合う行が無い" />}
    />
  );
}
