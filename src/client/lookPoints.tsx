/** 元の行の数字を、そのまま使う見せ方。散らばり方と、散布図。 */
import { BoxPlot, Histogram, ScatterChart } from '@najimu/charts/preact';
import { Muted, Stack } from '@najimu/ui/preact';

import { usedRows } from '../bi/files.ts';
import { rowsAt, stepOf, writerOf } from '../bi/shape.ts';
import type { Column, Table } from '../bi/table.ts';
import { median, numbers } from '../math.ts';
import { type DrawProps, heightOf, type LookProps } from './lookParts.ts';

const numberColumns = ({ columns }: Table): Column[] =>
  columns.filter(({ type }) => type === 'number');
const pick = (table: Table, id: string | undefined, spare: number): Column | undefined => {
  const all = numberColumns(table);
  return all.find((column) => column.id === id) ?? all[spare];
};
/** 列の数字。数字の無い行は抜く */
const reader = (table: Table, column: Column) => {
  const at = table.columns.findIndex(({ id }) => id === column.id);
  return (i: number): number | null => {
    const value = table.rows[i]?.[at];
    return typeof value === 'number' ? value : null;
  };
};

/** これより細かいと、狭いパネルで目盛りの文字が重なる */
const BINS = 10;
export function Spread({
  answer,
  source,
  title,
  style,
  query,
}: DrawProps & Pick<LookProps, 'query'>) {
  const column =
    source === undefined ? undefined : pick(source.table, style.x ?? query.measure.column, 0);
  if (source === undefined || column === undefined) return <Muted>数字の列が無い</Muted>;
  const values = numbers(usedRows(answer).map(reader(source.table, column)));
  const write = writerOf({ unit: column.unit ?? '' }, style.digits);
  const step = stepOf(column.unit ?? '', values);
  const middle = median(values);
  if (middle === null) return <Muted>まだ数字が無い</Muted>;
  return (
    <Stack gap="s">
      <Histogram
        label={title}
        values={values.map((value) => value / step)}
        count={BINS}
        percentiles={[0.5, 0.9]}
        format={(value: number) => write(value * step)}
        xLabel={column.title}
        countLabel="件数"
        height={heightOf(style)}
      />
      <Muted>
        {values.length.toLocaleString('ja-JP')}件。半分は {write(middle)} まで
      </Muted>
    </Stack>
  );
}

/** 答えの組ごとに、元の行の数字を全部渡す。件数は、少ないと箱が当てにならないので、名前に付ける */
export function Boxes({
  answer,
  source,
  title,
  style,
  query,
}: DrawProps & Pick<LookProps, 'query'>) {
  const column =
    source === undefined ? undefined : pick(source.table, style.x ?? query.measure.column, 0);
  if (source === undefined || column === undefined) return <Muted>数字の列が無い</Muted>;
  const read = reader(source.table, column);
  const boxes = answer.groups.flatMap(({ label }, at) => {
    const values = numbers(rowsAt(answer, at).map(read));
    return values.length === 0 ? [] : [{ label, values }];
  });
  if (boxes.length === 0) return <Muted>まだ数字が無い</Muted>;
  const unit = column.unit ?? '';
  const write = writerOf({ unit }, style.digits);
  const step = stepOf(
    unit,
    boxes.flatMap(({ values }) => values),
  );
  return (
    <Stack gap="s">
      <BoxPlot
        label={title}
        rows={boxes.map(({ label, values }) => ({
          label: `${label}（${values.length.toLocaleString('ja-JP')}件）`,
          values: values.map((value) => value / step),
        }))}
        format={(value: number) => write(value * step)}
        xLabel={answer.by?.title ?? ''}
        log={style.log === true}
        {...(style.max === undefined ? {} : { max: style.max / step })}
      />
      <Muted>{column.title}</Muted>
    </Stack>
  );
}

export function Points({ answer, source, title, style, onOpen }: DrawProps) {
  if (source === undefined) return null;
  const { table } = source;
  const [x, y] = [pick(table, style.x, 0), pick(table, style.y, 1)];
  if (x === undefined || y === undefined) return <Muted>散布図には、数字の列が 2 つ要る</Muted>;
  const [readX, readY] = [reader(table, x), reader(table, y)];
  const nameAt = table.columns.findIndex(({ type }) => type === 'text');
  const kinds = answer.series.length > 1;
  const data = answer.series.flatMap((one, k) =>
    [...new Set(one.rows.flat())].flatMap((i) => {
      const [h, v] = [readX(i), readY(i)];
      return h === null || v === null
        ? []
        : [
            {
              id: `${k} ${i}`,
              row: i,
              name: String(table.rows[i]?.[nameAt] ?? i),
              h,
              v,
              kind: String(k),
            },
          ];
    }),
  );
  if (data.length === 0) return <Muted>まだ数字が無い</Muted>;
  const [stepX, stepY] = [
    stepOf(
      x.unit ?? '',
      data.map(({ h }) => h),
    ),
    stepOf(
      y.unit ?? '',
      data.map(({ v }) => v),
    ),
  ];
  const goal = style.goal === undefined ? [] : [style.goal];
  const writeX = writerOf({ unit: x.unit ?? '' }, style.digits);
  const write = writerOf({ unit: y.unit ?? '' }, style.digits);
  return (
    <ScatterChart
      label={title}
      data={data.map((one) => ({ ...one, h: one.h / stepX, v: one.v / stepY }))}
      name="name"
      x={{ key: 'h', label: x.title, format: (value: number) => writeX(value * stepX) }}
      y={{ key: 'v', label: y.title, format: (value: number) => write(value * stepY) }}
      marks={goal.map((value) => ({ value: value / stepY, label: `目標 ${write(value)}` }))}
      {...(kinds
        ? {
            group: 'kind',
            series: answer.series.map(({ label }, k) => ({ key: String(k), label })),
          }
        : {})}
      height={heightOf(style)}
      {...(onOpen === undefined
        ? {}
        : {
            onOpen: (_id: string, { row }: Readonly<Record<string, unknown>>) => {
              if (typeof row === 'number') onOpen([row]);
            },
          })}
    />
  );
}
