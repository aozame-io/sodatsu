/** ボード全体に効く絞り込み。同じ列のある表から作ったパネルに、まとめて効く。 */
import { PlusIcon } from '@najimu/icons/preact';
import {
  FilterBar,
  type FilterField,
  type Filters,
  Menu,
  MenuItem,
  Stack,
  Tags,
} from '@najimu/ui/preact';
import { useMemo, useState } from 'preact/hooks';

import { labelOf } from '../bi/groups.ts';
import type { Filter, Query } from '../bi/query.ts';
import type { Column, Table, Value } from '../bi/table.ts';
import { fromBar, toBar } from './barFilters.ts';
import { useApp } from './context.ts';
import { comparesFor, valuesIn } from './queryWords.ts';

/** 値がこれより多い列は、選ぶ代わりに文字で探す */
const MOST_OPTIONS = 40;
/** 最初から並べる列の数 */
const MOST_FIELDS = 4;
const wordOf = (value: Value): string => {
  if (typeof value === 'boolean') return value ? 'はい' : 'いいえ';
  return value === null || value === '' ? 'なし' : String(value);
};

/** 「マージした時刻 12/23 00:00 から」 */
function textOf(filter: Filter, tables: readonly Table[], tz: number): string {
  const column = tables.flatMap(({ columns }) => columns).find(({ id }) => id === filter.column);
  if (column === undefined) return filter.column;
  const { value = null } = filter;
  const values: readonly Value[] = typeof value === 'object' && value !== null ? value : [value];
  const word = comparesFor(column.type, filter.is).find(({ id }) => id === filter.is)?.title ?? '';
  const isBare = filter.is === 'empty' || filter.is === 'filled';
  return [
    column.title,
    ...(isBare ? [] : [values.map((one) => labelOf(one, column, tz)).join('、')]),
    ...(filter.is === 'in' || filter.is === 'eq' ? [] : [word]),
  ].join(' ');
}

type Candidate = { field: FilterField; column: Column; uses: number };
/** パネルが使う表の列。同じ id と種類の列は、1 つにまとめる */
function candidatesOf(tables: readonly Table[]): Candidate[] {
  const all = tables.flatMap((table) => table.columns.map((column) => ({ table, column })));
  return [...Map.groupBy(all, ({ column }) => `${column.id} ${column.type}`).values()].flatMap(
    (same): Candidate[] => {
      const [first] = same;
      // 期間は、ページで選ぶ
      if (first === undefined || first.column.type === 'time') return [];
      const { column } = first;
      if (same.some(({ table }) => table.link === column.id)) return [];
      const base = { column, uses: same.length };
      const { id, title, type } = column;
      if (type === 'number') return [{ ...base, field: { id, title, filter: 'number' } }];
      const counts = new Map<Value, number>();
      same.forEach(({ table }) =>
        valuesIn(table, id).forEach(({ value, count }) => {
          counts.set(value, (counts.get(value) ?? 0) + count);
        }),
      );
      if (counts.size < 2) return [];
      if (counts.size > MOST_OPTIONS) return [{ ...base, field: { id, title, filter: 'text' } }];
      const options = [...counts]
        .toSorted((a, b) => b[1] - a[1])
        .map(([value, count]) => ({ id: JSON.stringify(value), title: wordOf(value), count }));
      return [{ ...base, field: { id, title, filter: options } }];
    },
  );
}
const isChoice = ({ field: { filter } }: Candidate): boolean => typeof filter !== 'string';

type Props = {
  queries: readonly Query[];
  filters: readonly Filter[];
  onChange: (filters: Filter[]) => void;
};
export function BoardFilters({ queries, filters, onChange }: Props) {
  const { tables, tz } = useApp().screen;
  const [added, setAdded] = useState<readonly string[]>([]);
  const names = [...new Set(queries.map(({ table }) => table))].join(' ');
  const candidates = useMemo(
    () =>
      candidatesOf(tables.filter(({ id }) => names.split(' ').includes(id))).toSorted(
        (a, b) => b.uses - a.uses || Number(isChoice(b)) - Number(isChoice(a)),
      ),
    [tables, names],
  );
  if (candidates.length === 0) return null;
  const { bar, others } = toBar(
    filters,
    candidates.map(({ field }) => field),
  );
  const first = new Set(candidates.filter(isChoice).slice(0, MOST_FIELDS));
  const shown = candidates.filter(
    (one) => first.has(one) || one.field.id in bar || added.includes(one.field.id),
  );
  const rest = candidates.filter((one) => !shown.includes(one));
  return (
    <Stack gap="s">
      <Stack row gap="s">
        <FilterBar
          label="ボード全体の絞り込み"
          fields={shown.map(({ field }) => field)}
          filters={bar}
          onFilter={(next: Filters) => onChange([...others, ...fromBar(next)])}
        />
        {rest.length === 0 ? null : (
          <Menu label="ほかの列で絞る" icon={<PlusIcon />}>
            {rest.map(({ field: { id, title } }) => (
              <MenuItem key={id} title={title} onClick={() => setAdded((now) => [...now, id])} />
            ))}
          </Menu>
        )}
      </Stack>
      {others.length === 0 ? null : (
        <Tags
          label="グラフから絞った条件"
          items={others.map((filter, i) => ({ id: String(i), title: textOf(filter, tables, tz) }))}
          removeLabel={(title) => `「${title}」を外す`}
          onRemove={(id) => onChange(filters.filter((one) => one !== others[Number(id)]))}
        />
      )}
    </Stack>
  );
}
