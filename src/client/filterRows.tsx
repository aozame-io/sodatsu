/** 絞り込みの条件を、1 行ずつ足して直す。 */
import { PlusIcon, TrashIcon } from '@najimu/icons/preact';
import {
  Button,
  DatePicker,
  FormField,
  IconButton,
  MultiSelect,
  NumberField,
  Select,
  Stack,
  TextField,
} from '@najimu/ui/preact';

import type { Filter } from '../bi/query.ts';
import { type Column, placeOf, type Table, type Value } from '../bi/table.ts';
import { DAY, HOUR } from '../time.ts';
import { dayText } from '../view/term.ts';
import { Choose } from './choose.tsx';
import { comparesFor, firstFilter, valuesIn } from './queryWords.ts';

/** 選ぶ欄に並べる値の数。これより多ければ、打って探した中から選ぶ */
const MOST_VALUES = 500;
const idOf = (value: Value): string => JSON.stringify(value);
const wordOf = (value: Value): string => (value === null || value === '' ? 'なし' : String(value));

type RowProps = {
  filter: Filter;
  table: Table;
  tz: number;
  onChange: (filter: Filter) => void;
};

function ValueField({ filter, column, table, tz, onChange }: RowProps & { column: Column }) {
  if (filter.is === 'empty' || filter.is === 'filled') return null;
  const { is, column: id } = filter;
  if (is === 'in') {
    const items = valuesIn(table, id)
      .slice(0, MOST_VALUES)
      .map(({ value, count }) => ({ id: idOf(value), title: wordOf(value), value, count }));
    return (
      <FormField label="値">
        {(control) => (
          <MultiSelect
            {...control}
            items={items.map((item) => ({ ...item, description: `${item.count}件` }))}
            value={filter.value.map((value) => ({
              id: idOf(value),
              title: wordOf(value),
              value,
              count: 0,
              description: '',
            }))}
            onChange={(next) => onChange({ column: id, is, value: next.map(({ value }) => value) })}
          />
        )}
      </FormField>
    );
  }
  const { value } = filter;
  const set = (next: Value): void => onChange({ column: id, is, value: next });
  if (column.type === 'flag')
    return (
      <FormField label="値">
        {(control) => (
          <Select
            {...control}
            value={String(value)}
            onChange={(event) => set(event.currentTarget.value === 'true')}
          >
            <option value="true">はい</option>
            <option value="false">いいえ</option>
          </Select>
        )}
      </FormField>
    );
  if (column.type === 'number')
    return (
      <FormField label={column.unit === undefined ? '値' : `値（${column.unit}）`}>
        {(control) => (
          <NumberField
            {...control}
            step="any"
            value={typeof value === 'number' ? value : ''}
            decreaseLabel="減らす"
            increaseLabel="増やす"
            onInput={(event) => {
              const text = event.currentTarget.value;
              if (text !== '' && Number.isFinite(Number(text))) set(Number(text));
            }}
          />
        )}
      </FormField>
    );
  if (column.type === 'time')
    return (
      <FormField label="日">
        {(control) => (
          <DatePicker
            {...control}
            openLabel="カレンダーを開く"
            value={typeof value === 'number' ? dayText(value, tz) : undefined}
            onChange={(day) => {
              if (day === undefined) return;
              const start = Date.parse(`${day}T00:00:00Z`) - tz * HOUR;
              // 「以下」は、その日の終わりまで
              set(is === 'under' ? start + DAY - 1 : start);
            }}
          />
        )}
      </FormField>
    );
  return (
    <FormField label="値">
      {(control) => (
        <TextField
          {...control}
          value={typeof value === 'string' ? value : ''}
          onInput={(event) => set(event.currentTarget.value)}
        />
      )}
    </FormField>
  );
}

/** 比べ方を変えても、使える値は残す */
function withCompare(filter: Filter, is: Filter['is'], first: Filter): Filter {
  const { column } = filter;
  if (is === 'empty' || is === 'filled') return { column, is };
  const { value = null } = filter;
  const old = typeof value === 'object' ? (value === null ? null : (value[0] ?? null)) : value;
  if (is === 'in') return { column, is, value: old === null ? [] : [old] };
  const start = typeof first.value === 'object' ? '' : (first.value ?? '');
  return { column, is, value: old ?? start };
}

type Props = {
  filters: readonly Filter[];
  table: Table;
  tz: number;
  onChange: (filters: Filter[]) => void;
};
export function FilterRows({ filters, table, tz, onChange }: Props) {
  const { columns } = table;
  const firstOf = (column: Column): Filter =>
    firstFilter(
      column,
      valuesIn(table, column.id).map(({ value }) => value),
    );
  const add = (): void => {
    const column = columns.find(({ type }) => type === 'text') ?? columns[0];
    if (column !== undefined) onChange([...filters, firstOf(column)]);
  };
  const put = (at: number, filter: Filter): void => onChange(filters.with(at, filter));
  return (
    <Stack gap="l">
      {filters.map((filter, i) => {
        const column = columns[placeOf(table, filter.column)];
        return (
          // oxlint-disable-next-line react/no-array-index-key -- 条件には名前が無く、同じものを 2 つ置ける
          <Stack key={i} gap="s">
            <Stack row gap="s" align="between">
              <Choose
                label={`条件 ${i + 1}`}
                value={filter.column}
                items={columns}
                onPick={(id) => {
                  const next = columns.find((one) => one.id === id);
                  if (next !== undefined) put(i, firstOf(next));
                }}
              />
              <IconButton
                icon={<TrashIcon />}
                label={`条件 ${i + 1} を外す`}
                onClick={() => onChange(filters.toSpliced(i, 1))}
              />
            </Stack>
            {column === undefined ? null : (
              <>
                <Choose
                  label="比べ方"
                  value={filter.is}
                  items={comparesFor(column.type, filter.is)}
                  onPick={(is) => {
                    if (is !== undefined) put(i, withCompare(filter, is, firstOf(column)));
                  }}
                />
                <ValueField
                  filter={filter}
                  column={column}
                  table={table}
                  tz={tz}
                  onChange={(next) => put(i, next)}
                />
              </>
            )}
          </Stack>
        );
      })}
      <Stack row>
        <Button size="s" onClick={add}>
          <PlusIcon /> 条件を足す
        </Button>
      </Stack>
    </Stack>
  );
}
