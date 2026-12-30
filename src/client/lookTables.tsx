/** 表の見せ方。集計した表と、1 件ずつの一覧。 */
import { Badge, Button, DataTable, Empty, Link, Muted } from '@najimu/ui/preact';
import type { ComponentChildren } from 'preact';

import { usedRows } from '../bi/files.ts';
import { rowsAt, writerOf } from '../bi/shape.ts';
import { type Level, levelOf } from '../bi/style.ts';
import type { Column, Value } from '../bi/table.ts';
import { numbers, sum } from '../math.ts';
import { clock, date } from '../view/metrics.ts';
import { useApp } from './context.ts';
import type { DrawProps } from './lookParts.ts';

/** パネルが長くなりすぎないように、はじめは少しだけ出す */
const FIRST = 15;
const NONE = <Empty title="合う行が無い" />;

function Amount({
  value,
  write,
  levels,
}: {
  value: number | null;
  write: DrawProps['write'];
  levels: readonly Level[] | undefined;
}) {
  if (value === null) return <Muted>―</Muted>;
  const level = levelOf(levels, value);
  return (
    <span class="digits">
      {level === null ? null : <Badge tone={level.tone}>{level.label}</Badge>} {write(value)}
    </span>
  );
}

const nameCell = (label: string, open: (() => void) | undefined) =>
  open === undefined ? (
    label
  ) : (
    <Button emphasis="quiet" size="s" onClick={open}>
      {label}
    </Button>
  );
const linked = (text: ComponentChildren, href: Value | undefined) =>
  typeof href === 'string' && /^https?:/u.test(href) ? (
    <Link href={href} target="_blank" rel="noopener">
      {text}
    </Link>
  ) : (
    text
  );

const TOTAL = '合計';
export function Grid({ answer, title, write, style, adds, before, onOpen }: DrawProps) {
  const { by, groups, series } = answer;
  // 並べ替えたあとの答えと、行の数がずれるものは出さない
  const [last] = series.length === 1 ? (before?.series ?? []) : [];
  const past = last?.values.length === groups.length ? last.values : null;
  const rows = groups.map(({ label, value }, at) => ({
    id: String(at),
    at,
    label,
    // 時刻と数字は、書き方ではなく、もとの値で並べる
    key: typeof value === 'boolean' || value === null ? label : value,
    values: series.map(({ values }) => values[at] ?? null),
    past: past?.[at] ?? null,
  }));
  type Row = (typeof rows)[number];
  const totalOf = (all: readonly Row[], k: number): number =>
    sum(numbers(all.map(({ values }) => values[k] ?? null)));
  const writes = series.map(({ unit }) =>
    unit === undefined ? write : writerOf({ unit }, style.digits),
  );
  const cell = (value: number | null, k = 0) => (
    <Amount value={value} write={writes[k] ?? write} levels={style.levels} />
  );
  const wide = adds && series.length > 1;
  return (
    <DataTable
      label={title}
      rows={rows}
      showFirst={FIRST}
      empty={NONE}
      columns={[
        {
          id: 'by',
          title: by?.title ?? '',
          cell: ({ at, label }: Row) =>
            nameCell(label, onOpen && (() => onOpen(rowsAt(answer, at)))),
          value: ({ key }: Row) => key,
          sortable: true,
          ...(adds ? { total: () => TOTAL } : {}),
        },
        ...series.map(({ label }, k) => ({
          id: `s${k}`,
          title: series.length === 1 ? title : label,
          cell: ({ values }: Row) => cell(values[k] ?? null, k),
          value: ({ values }: Row) => values[k] ?? null,
          sortable: true,
          end: true,
          nowrap: true,
          ...(adds ? { total: (all: readonly Row[]) => write(totalOf(all, k)) } : {}),
        })),
        ...(past === null
          ? []
          : [
              {
                id: 'past',
                title: 'その前の期間',
                cell: (row: Row) => cell(row.past),
                value: (row: Row) => row.past,
                sortable: true,
                end: true,
                nowrap: true,
                ...(adds
                  ? {
                      total: (all: readonly Row[]) =>
                        write(sum(numbers(all.map((row) => row.past)))),
                    }
                  : {}),
              },
            ]),
        ...(wide
          ? [
              {
                id: 'total',
                title: TOTAL,
                cell: ({ values }: Row) => write(sum(numbers(values))),
                value: ({ values }: Row) => sum(numbers(values)),
                sortable: true,
                end: true,
                nowrap: true,
                total: (all: readonly Row[]) =>
                  write(sum(all.map(({ values }) => sum(numbers(values))))),
              },
            ]
          : []),
      ]}
    />
  );
}

const FLAGS = { true: 'はい', false: 'いいえ' } as const;
export function RawRows({ answer, source, title, style }: DrawProps) {
  const { tz } = useApp().screen;
  if (source === undefined) return null;
  const { table } = source;
  const rows = usedRows(answer).flatMap((i) => {
    const values = table.rows[i];
    return values === undefined ? [] : [{ id: String(i), values }];
  });
  type Row = (typeof rows)[number];
  const linkAt = table.columns.findIndex(({ id }) => id === table.link);
  const shown = table.columns
    .map((column, at) => ({ column, at }))
    .filter(({ column, at }) => at !== linkAt && (style.columns?.includes(column.id) ?? true));
  const textOf = (value: Value, column: Column) => {
    if (value === null) return <Muted>―</Muted>;
    if (typeof value === 'boolean') return FLAGS[`${value}`];
    if (typeof value === 'string') return value;
    if (column.type === 'time') return `${date(value, tz)} ${clock(value, tz)}`;
    return writerOf({ unit: column.unit ?? '' }, style.digits)(value);
  };
  return (
    <DataTable
      label={title}
      rows={rows}
      showFirst={FIRST}
      empty={NONE}
      columns={shown.map(({ column, at }, place) => ({
        id: column.id,
        title: column.title,
        sortable: true,
        end: column.type === 'number',
        nowrap: column.type !== 'text',
        hideable: place > 0,
        ...(column.type === 'time'
          ? {}
          : {
              filter:
                column.type === 'number'
                  ? ('number' as const)
                  : column.type === 'flag'
                    ? ('select' as const)
                    : ('text' as const),
            }),
        value: ({ values }: Row) => {
          const value = values[at] ?? null;
          return typeof value === 'boolean' ? FLAGS[`${value}`] : value;
        },
        cell: ({ values }: Row) =>
          linked(textOf(values[at] ?? null, column), place === 0 ? values[linkAt] : undefined),
      }))}
    />
  );
}
