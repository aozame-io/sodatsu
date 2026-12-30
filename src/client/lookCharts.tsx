/** 軸のある見せ方。折れ線、面、棒、積み上げ、割合の棒。 */
import {
  BarChart,
  type ChartEvent,
  type ChartMark,
  type ChartRow,
  type ChartSeries,
  LineChart,
} from '@najimu/charts/preact';
import { Muted, Stack } from '@najimu/ui/preact';

import {
  averageOf,
  beside,
  fewSeries,
  isTime,
  linked,
  REST,
  rowsAt,
  stepOf,
  trendOf,
} from '../bi/shape.ts';
import { levelOf, type LookStyle } from '../bi/style.ts';
import { numbers, sum } from '../math.ts';
import { marksAt } from '../view/events.ts';
import { type DrawProps, GREY, heightOf, TONE_COLOR } from './lookParts.ts';

const keyOf = (i: number): string => `s${i}`;
const marksOf = (
  { goal }: LookStyle,
  write: (value: number) => string,
  step: number,
): ChartMark[] =>
  goal === undefined ? [] : [{ value: goal / step, label: `目標 ${write(goal)}` }];

type Extra = { key: string; label: string; values: (number | null)[] };
const dashed = ({ key, label }: Extra): ChartSeries => ({ key, label, dashed: true });
const over = (extra: Extra): ChartSeries => ({ ...dashed(extra), shape: 'line' });

/** 出来事の印。kept は、描く所の番号 */
function eventsOn({ answer, happened = [] }: DrawProps, kept?: readonly number[]): ChartEvent[] {
  if (!isTime(answer)) return [];
  const places = answer.groups.map(({ label, value, to }) => ({
    label,
    from: typeof value === 'number' ? value : undefined,
    to,
  }));
  return marksAt(happened, places, kept);
}

function frameOf({ answer, title, write, style, onOpen }: DrawProps, extras: readonly Extra[]) {
  const { groups, series, by, unit } = answer;
  const step = stepOf(unit, [
    ...series.flatMap(({ values }) => values),
    ...extras.flatMap(({ values }) => values),
    style.goal ?? null,
  ]);
  const scaled = (value: number | null | undefined): number | null =>
    typeof value === 'number' ? value / step : null;
  return {
    label: title,
    data: groups.map(({ label }, i): ChartRow => ({
      at: i,
      label,
      ...Object.fromEntries(series.map(({ values }, k) => [keyOf(k), scaled(values[i])])),
      ...Object.fromEntries(extras.map(({ key, values }) => [key, scaled(values[i])])),
    })),
    x: 'label',
    xLabel: by?.title ?? '',
    series: series.map(({ label }, k): ChartSeries => ({
      key: keyOf(k),
      label: series.length === 1 ? title : label,
      ...(label === REST && series.length > 1 ? { color: GREY } : {}),
    })),
    format: (value: number) => write(value * step),
    marks: marksOf(style, write, step),
    height: heightOf(style),
    ...(style.min === undefined ? {} : { min: style.min / step }),
    ...(style.max === undefined ? {} : { max: style.max / step }),
    ...(onOpen === undefined
      ? {}
      : {
          onOpen: ({ at }: ChartRow) => {
            if (typeof at === 'number') onOpen(rowsAt(answer, at));
          },
        }),
  };
}

/** 数字から出す線。ならした線と、傾き */
function drawnFrom(values: readonly (number | null)[], { average, trend }: LookStyle): Extra[] {
  const slope = trend === true ? trendOf(values) : null;
  return [
    // 点が足りないときは、線の無い凡例だけを出さない
    ...(average === undefined || values.length < average
      ? []
      : [
          {
            key: 'average',
            label: `${average}個ずつの平均`,
            values: averageOf(values, average),
          },
        ]),
    ...(slope === null ? [] : [{ key: 'trend', label: '傾き', values: slope }]),
  ];
}

/** 重ねる線は、線が 1 本のときだけ。何本もあると、どの線のものか分からない */
function extrasOf({ answer, before, style }: DrawProps): Extra[] {
  const [only] = answer.series;
  if (only === undefined || answer.series.length > 1) return [];
  const [last] = before?.series ?? [];
  const values =
    last === undefined || !isTime(answer) ? null : beside(last.values, answer.groups.length);
  return [
    ...(values === null || values.every((value) => value === null)
      ? []
      : [{ key: 'before', label: 'その前の期間', values }]),
    ...drawnFrom(only.values, style),
  ];
}

/** 棒に重ねる線。積み上げでは合計の線。時間のほかで分けたら、となりとの平均に意味が無い */
function linesOver({ answer, style }: DrawProps, stacked: boolean): Extra[] {
  const { series, groups } = answer;
  if (!isTime(answer) || (series.length > 1 && !stacked)) return [];
  const totals = groups.map((_, i) => {
    const values = numbers(series.map((one) => one.values[i] ?? null));
    return values.length === 0 ? null : sum(values);
  });
  return drawnFrom(totals, style);
}

export function Line({ area = false, ...given }: DrawProps & { area?: boolean }) {
  const props = { ...given, answer: fewSeries(given.answer, given.adds) };
  const extras = extrasOf(props);
  const frame = frameOf(props, extras);
  // 傾きは、どこにでも値がある。測った数字だけを見て決める
  const measured = [...props.answer.series, ...extras.filter(({ key }) => key === 'before')].map(
    ({ values }) => values,
  );
  const kept = linked(measured, frame.data.length);
  const chart = (
    <LineChart
      {...frame}
      area={area}
      events={eventsOn(props, kept)}
      data={frame.data.filter((_, i) => kept.includes(i))}
      series={[...frame.series, ...extras.map(dashed)]}
    />
  );
  const skipped = frame.data.length - kept.length;
  return skipped === 0 ? (
    chart
  ) : (
    <Stack gap="s">
      {chart}
      <Muted>数字の無い {skipped} か所は、詰めて結んでいる</Muted>
    </Stack>
  );
}

export function Bar({ stacked = false, ...given }: DrawProps & { stacked?: boolean | 'share' }) {
  const props = { ...given, answer: fewSeries(given.answer, given.adds) };
  const { answer, style, write } = props;
  const [last] =
    stacked === false && answer.series.length === 1 ? (props.before?.series ?? []) : [];
  const extras =
    last?.values.length === answer.groups.length
      ? [{ key: 'before', label: 'その前の期間', values: last.values }]
      : [];
  const lines = stacked === 'share' ? [] : linesOver(props, stacked);
  const plain = frameOf(props, [...extras, ...lines]);
  const frame = {
    ...plain,
    events: eventsOn(props),
    series: [
      ...extras.map(({ key, label }): ChartSeries => ({ key, label, color: GREY })),
      ...plain.series,
    ],
  };
  if (stacked === 'share') {
    // 縦の軸は 0 から 1 までの割合になるので、数字で決めた目標と端は使えない
    const { min: _min, max: _max, ...rest } = frame;
    return <BarChart {...rest} marks={[]} stacked="share" />;
  }
  const [only, ...others] = frame.series;
  const overlaid = lines.map(over);
  const { levels = [] } = style;
  if (only === undefined || others.length > 0 || levels.length === 0)
    return <BarChart {...frame} series={[...frame.series, ...overlaid]} stacked={stacked} />;
  // 段の言葉は、凡例と、乗せたときの数字と、表に出る
  return (
    <BarChart
      {...frame}
      data={frame.data.map((row, i) => {
        const level = levelOf(levels, answer.series[0]?.values[i] ?? null);
        return level === null ? row : { ...row, color: TONE_COLOR[level.tone] };
      })}
      series={[
        {
          ...only,
          rowColor: 'color',
          rowColors: levels.map(({ from, label, tone }) => ({
            color: TONE_COLOR[tone],
            label: `${label}（${write(from)}から）`,
          })),
        },
        ...overlaid,
      ]}
    />
  );
}
