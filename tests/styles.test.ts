import { describe, expect, test } from 'bun:test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import type { ComponentChild } from 'preact';
import { renderToString } from 'preact-render-to-string';

import { chartStyles } from '../src/render/styles.ts';
import {
  BarList,
  Candlestick,
  chartsJa,
  DonutChart,
  FlameGraph,
  Funnel,
  Gauge,
  h,
  Heatmap,
  Histogram,
  HostMap,
  ja,
  Sankey,
  ServiceMap,
  Sparkline,
  StateTimeline,
  Treemap,
  UiProvider,
} from '../src/ui.ts';

const read = (name: string) =>
  readFile(fileURLToPath(import.meta.resolve(`@najimu/charts/${name}`)), 'utf8');

describe('グラフのスタイル', () => {
  test('グラフが無ければ、入れない', async () => {
    expect(await chartStyles('<p class="najimu-muted">文だけ</p>')).toBe('');
  });

  test('使う分だけを入れる', async () => {
    expect(await chartStyles('<figure class="najimu-chart">')).toBe(
      await read('styles/barChart.css'),
    );
    expect(await chartStyles('<div class="najimu-gauge">')).toBe(await read('styles/gauge.css'));
    const css = await chartStyles('"najimu-chart" "najimu-barList-list" "najimu-scatterChart-dot"');
    expect(css).toBe(`${await read('styles/barList.css')}${await read('styles/scatterChart.css')}`);
  });

  test('2 種類でも使う分だけにし、全部入りより大きくなるときは、全部入りにする', async () => {
    expect(await chartStyles('najimu-chart najimu-heatmap najimu-treemap')).toBe(
      `${await read('styles/heatmap.css')}${await read('styles/treemap.css')}`,
    );
    expect(
      await chartStyles('najimu-chart najimu-heatmap najimu-treemap najimu-sankey najimu-hostMap'),
    ).toBe(await read('styles.css'));
  });

  const items = [
    { label: 'a', value: 3 },
    { label: 'b', value: 1 },
  ];
  const label = '例';
  const [from, to] = ['2026-06-01T00:00', '2026-06-02T00:00'];
  const nodes: [string, () => ComponentChild][] = [
    ['BarList', () => h(BarList, { label, items })],
    [
      'Candlestick',
      () => h(Candlestick, { label, data: [{ label: 'a', open: 1, high: 4, low: 1, close: 3 }] }),
    ],
    ['DonutChart', () => h(DonutChart, { label, items })],
    ['FlameGraph', () => h(FlameGraph, { label, root: { label: 'a', value: 3 } })],
    ['Funnel', () => h(Funnel, { label, items })],
    ['Gauge', () => h(Gauge, { label, value: 40, max: 100 })],
    ['Heatmap', () => h(Heatmap, { label, columns: ['a'], rows: [{ label: 'b', values: [1] }] })],
    ['Histogram', () => h(Histogram, { label, values: [1, 2, 2, 3] })],
    ['HostMap', () => h(HostMap, { label, groups: [{ label: 'a', items }] })],
    ['Sankey', () => h(Sankey, { label, flows: [{ from: 'a', to: 'b', value: 1 }] })],
    [
      'ServiceMap',
      () =>
        h(ServiceMap, {
          label,
          nodes: [
            { key: 'a', label: 'a' },
            { key: 'b', label: 'b' },
          ],
          links: [{ from: 'a', to: 'b' }],
        }),
    ],
    ['Sparkline', () => h(Sparkline, { label, values: [1, 2] })],
    [
      'StateTimeline',
      () =>
        h(StateTimeline, {
          label,
          from,
          to,
          states: [{ key: 'red', label: '赤' }],
          rows: [{ label: 'main', spans: [{ from, state: 'red' }] }],
        }),
    ],
    ['Treemap', () => h(Treemap, { label, items })],
  ];
  test.each(nodes)('自作のパネルの %s も、描いた HTML からスタイルが見つかる', async (_, node) => {
    const html = renderToString(
      h(UiProvider, { locale: 'ja-JP', words: { ja: [ja, chartsJa] } }, node()),
    );
    const classes = (css: string) =>
      new Set([...css.matchAll(/\.(najimu-[\w-]+)/gu)].map((found) => found[1] ?? ''));
    const full = await read('styles.css');
    const all = classes(full);
    const used = [...html.matchAll(/class="([^"]*)"/gu)]
      .flatMap((found) => (found[1] ?? '').split(' '))
      .filter((name) => all.has(name));
    expect(used).not.toEqual([]);
    const css = await chartStyles(html);
    const has = classes(css);
    expect(used.filter((name) => !has.has(name))).toEqual([]);
    expect(css.length).toBeLessThan(full.length);
  });
});
