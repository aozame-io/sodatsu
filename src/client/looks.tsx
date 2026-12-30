/** 答えの見せ方。グラフや表の種類を足すときは、src/bi/look.ts に名前を、ここに描く部品を書く。 */
import { BarChart, LineChart } from '@najimu/charts/preact';
import { Muted, Stat, Table as Grid } from '@najimu/ui/preact';

import type { Answer } from '../bi/answer.ts';
import type { LookId } from '../bi/look.ts';
import type { Query } from '../bi/query.ts';
import type { Table } from '../bi/table.ts';
import { amountText } from '../units.ts';

export type LookProps = {
  look: LookId;
  /** 足してよい数か（件数か、中央値や割合か）は、measure.how で分かる */
  query: Query;
  answer: Answer;
  /** その前の期間の答え。「いまの状態」の表では無い */
  before?: Answer;
  /** 答えの rows の番号が指す、元の表 */
  source?: { table: Table };
  style?: Readonly<Record<string, unknown>>;
  title: string;
  /** 押した所の、元の表の行の番号 */
  onOpen?: (rows: readonly number[]) => void;
};

const textOf = (value: number | null, unit: string): string =>
  value === null ? '—' : amountText(value, unit);

function chartOf({ answer: { groups, series, unit }, title }: LookProps) {
  return {
    label: title,
    x: 'group',
    data: groups.map(({ label }, i) => ({
      group: label,
      ...Object.fromEntries(series.map(({ values }, at) => [`s${at}`, values[i] ?? null])),
    })),
    series: series.map(({ label }, at) => ({ key: `s${at}`, label })),
    format: (value: number) => textOf(value, unit),
  };
}

function OneNumber({ answer: { series, unit }, before }: LookProps) {
  const [first] = series;
  const old = before?.series[0]?.values[0] ?? null;
  return (
    <Stat
      label="全部で"
      value={textOf(first?.values[0] ?? null, unit)}
      {...(before === undefined
        ? {}
        : { change: old === null ? 'その前は数字が無い' : `その前は ${textOf(old, unit)}` })}
      hint={`数えたのは ${(first?.rows[0]?.length ?? 0).toLocaleString('ja-JP')}件`}
    />
  );
}

function Rows({ answer: { by, groups, series, unit }, title }: LookProps) {
  return (
    <Grid label={title}>
      <thead>
        <tr>
          <th scope="col">{by?.title ?? ''}</th>
          {series.map(({ label }) => (
            <th key={label} scope="col">
              {label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {groups.map(({ label }, i) => (
          <tr key={label}>
            <th scope="row">{label === '' ? '全部' : label}</th>
            {series.map((one) => (
              <td key={one.label}>{textOf(one.values[i] ?? null, unit)}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </Grid>
  );
}

export function Look(props: LookProps) {
  const { look, answer } = props;
  if (answer.series.every(({ rows }) => rows.every((list) => list.length === 0)))
    return <Muted>この期間に、合う行は無い</Muted>;
  if (look === 'number') return <OneNumber {...props} />;
  if (look === 'line') return <LineChart {...chartOf(props)} />;
  if (look === 'table') return <Rows {...props} />;
  return <BarChart {...chartOf(props)} />;
}
