/** グラフのパネルを、@najimu/charts の部品にする。乗せたときの数字も、データの表も、部品が付ける。 */
import {
  BarChart,
  BarList,
  type ChartRow,
  type ChartSeries,
  LineChart,
} from '@najimu/charts/preact';
import { Muted } from '@najimu/ui/preact';
import { type ComponentChild, h } from 'preact';

import type { Panel } from '../plugin.ts';

type Of<T extends Panel['type']> = Extract<Panel, { type: T }>;

const HEIGHT = 160;
const none = (): ComponentChild => h(Muted, null, 'まだ数字が無い');
/** 小数は 1 桁まで。単位を付ける */
const writer =
  (unit = '') =>
  (value: number): string =>
    `${(Math.round(value * 10) / 10).toLocaleString('ja-JP')}${unit}`;

export function chart({
  type,
  title,
  unit,
  points,
  horizontal,
}: Of<'line' | 'bars'> & { horizontal?: boolean }): ComponentChild {
  // 点が 1 つの折れ線は、線にならない
  if (points.length < (type === 'line' ? 2 : 1)) return none();
  const format = writer(unit);
  if (horizontal === true) return h(BarList, { label: title, items: points, format });
  return h(type === 'line' ? LineChart : BarChart, {
    label: title,
    data: points,
    x: 'label',
    xLabel: '時期',
    series: [{ key: 'value', label: title }],
    format,
    height: HEIGHT,
  });
}

const keyOf = (index: number): string => `part${index}`;
/** 積み上げ。色は順番で決め、「その他」だけは灰色にする */
export function stacked({ title, unit, series, points }: Of<'stacked'>): ComponentChild {
  if (points.length === 0 || series.length === 0) return none();
  return h(BarChart, {
    stacked: true,
    label: title,
    data: points.map(({ label, values }): ChartRow => ({
      label,
      ...Object.fromEntries(values.map((value, i) => [keyOf(i), value])),
    })),
    x: 'label',
    xLabel: '時期',
    series: series.map((name, i): ChartSeries => ({
      key: keyOf(i),
      label: name,
      ...(name === 'その他' ? { color: { light: '#8a8a8a', dark: '#7d7d7d' } } : {}),
    })),
    format: writer(unit),
    height: HEIGHT,
  });
}
