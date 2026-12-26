/** パネルを、Soroe UI の部品にする。 */
import { Card, Grid, Muted, Stat, Table } from '@soroe/ui/preact';
import { type ComponentChild, h } from 'preact';

import type { Period } from '../period.ts';
import type { Cell, Panel } from '../plugin.ts';
import { bars, legend, line, rows, stacked } from './charts.ts';

const cell = (value: Cell, unit = ''): string => {
  if (value === null) return '—';
  return `${typeof value === 'number' ? value.toLocaleString('ja-JP') : value}${unit}`;
};

type StatPanel = Extract<Panel, { type: 'stat' }>;

/** 直近とその前の差。上がるのが良いか悪いかは、数字ごとに違う */
function versus({ value, unit, compare }: StatPanel, label: string): object {
  if (compare === undefined) return {};
  const { prev, better } = compare;
  if (typeof value !== 'number' || prev === null) return { change: `その前の${label}は数字が無い` };
  const change = `その前の${label}は ${cell(prev, unit)}`;
  if (value === prev) return { change };
  const up = value > prev;
  const good = better === undefined ? undefined : (better === 'up') === up;
  const tone = good === undefined ? {} : { tone: good ? 'success' : 'danger' };
  return { change, trend: up ? 'up' : 'down', ...tone };
}

const card = (title: string, body: ComponentChild): ComponentChild =>
  h(Card, { title, level: 3 }, body);

function chart(panel: Extract<Panel, { type: 'line' | 'bars' }>): ComponentChild {
  const draw = panel.type === 'line' ? line : panel.horizontal === true ? rows : bars;
  const svg = draw(panel.points, panel.unit ?? '');
  return card(
    panel.title,
    svg === ''
      ? h(Muted, null, 'まだ数字が無い')
      : h('div', { class: 'chart', dangerouslySetInnerHTML: { __html: svg } }),
  );
}

function stack({
  title,
  unit,
  series,
  points,
}: Extract<Panel, { type: 'stacked' }>): ComponentChild {
  const svg = stacked(series, points, unit ?? '');
  const inner = `${legend(series)}${svg}`;
  return card(
    title,
    svg === ''
      ? h(Muted, null, 'まだ数字が無い')
      : h('div', { class: 'chart', dangerouslySetInnerHTML: { __html: inner } }),
  );
}

function table({ title, head, rows: body }: Extract<Panel, { type: 'table' }>): ComponentChild {
  const headRow = head.map((text, i) => h('th', { scope: 'col', class: i > 0 ? 'num' : '' }, text));
  const bodyRows = body.map((row) =>
    h(
      'tr',
      null,
      row.map((value, i) =>
        i > 0 ? h('td', { class: 'num' }, cell(value)) : h('th', { scope: 'row' }, cell(value)),
      ),
    ),
  );
  return card(
    title,
    h(Table, {
      label: title,
      children: [h('thead', null, h('tr', null, headRow)), h('tbody', null, bodyRows)],
    }),
  );
}

function one(panel: Panel, period: Period): ComponentChild {
  switch (panel.type) {
    case 'stat': {
      const { label, value, unit, hint } = panel;
      const more = { ...(hint === undefined ? {} : { hint }), ...versus(panel, period.label) };
      return h(Stat, { label, value: cell(value, value === null ? '' : unit), ...more });
    }
    case 'line':
    case 'bars': {
      return chart(panel);
    }
    case 'stacked': {
      return stack(panel);
    }
    case 'table': {
      return table(panel);
    }
    case 'text': {
      return h(Muted, null, panel.text);
    }
    case 'html': {
      break;
    }
  }
  return card(panel.title, panel.node);
}

/** 続いている数字は、横に並べる */
export function panelsOf(panels: readonly Panel[], period: Period): ComponentChild[] {
  const out: ComponentChild[] = [];
  let stats: ComponentChild[] = [];
  const flush = (): void => {
    if (stats.length > 0) out.push(h(Grid, { column: 's' }, stats));
    stats = [];
  };
  // oxlint-disable-next-line no-restricted-syntax -- 続いている数字を、次に数字でないものが来るまで貯める
  for (const panel of panels) {
    if (panel.type === 'stat') stats.push(one(panel, period));
    else {
      flush();
      out.push(one(panel, period));
    }
  }
  flush();
  return out;
}
