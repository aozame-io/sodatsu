/** パネルを、Najimu の部品にする。 */
import { Card, Disclosure, Grid, Muted, Stat, type StatProps, Table } from '@najimu/ui/preact';
import { type ComponentChild, h } from 'preact';

import type { Period } from '../period.ts';
import type { Cell, Panel } from '../plugin.ts';
import { amountText } from '../units.ts';
import { chart, stacked } from './charts.ts';

const cell = (value: Cell, unit = ''): string => {
  if (value === null) return '—';
  return typeof value === 'number' ? amountText(value, unit) : `${value}${unit}`;
};

type StatPanel = Extract<Panel, { type: 'stat' }>;

/** 直近とその前の差。上がるのが良いか悪いかは、数字ごとに違う */
function versus(
  { value, unit, compare }: StatPanel,
  label: string,
): Pick<StatProps, 'change' | 'trend' | 'tone'> {
  if (compare === undefined) return {};
  const { prev, better } = compare;
  if (typeof value !== 'number' || prev === null) return { change: `その前の${label}は数字が無い` };
  const change = `その前の${label}は ${cell(prev, unit)}`;
  if (value === prev) return { change };
  const up = value > prev;
  const good = better === undefined ? undefined : (better === 'up') === up;
  const trend = up ? 'up' : 'down';
  return good === undefined
    ? { change, trend }
    : { change, trend, tone: good ? 'success' : 'danger' };
}

/** 節の見出しに書く、名前と数字と、その前の数字 */
export const shownOf = (panel: StatPanel, { label }: Period) => ({
  label: panel.label,
  value: cell(panel.value, panel.value === null ? '' : panel.unit),
  ...versus(panel, label),
});

const card = (title: string, body: ComponentChild): ComponentChild =>
  h(Card, { title, level: 3 }, body);

/** これより短い文は折り返さない。狭い列で 1 文字ずつ縦に並ぶため */
const SHORT = 14;
/** 数字や時刻で始まらない文が入る列は、左にそろえる */
const isWords = (rows: readonly (readonly Cell[])[], i: number): boolean =>
  rows.some((row) => typeof row[i] === 'string' && !/^[\d#-]/u.test(row[i]));

function table({
  title,
  head,
  rows: body,
  folded,
}: Extract<Panel, { type: 'table' }>): ComponentChild {
  const sides = head.map((_, i) => (i === 0 ? '' : isWords(body, i) ? 'words' : 'num'));
  const headRow = head.map((text, i) => h('th', { scope: 'col', class: sides[i] }, text));
  const cellOf = (value: Cell, i: number): ComponentChild => {
    const text = cell(value);
    return h('td', { class: `${sides[i]}${text.length <= SHORT ? ' short' : ''}` }, text);
  };
  const bodyRows = body.map((row) =>
    h(
      'tr',
      null,
      row.map((value, i) => (i > 0 ? cellOf(value, i) : h('th', { scope: 'row' }, cell(value)))),
    ),
  );
  const made = h(Table, {
    label: title,
    children: [h('thead', null, h('tr', null, headRow)), h('tbody', null, bodyRows)],
  });
  return folded === true ? h(Disclosure, { title, level: 3, children: made }) : card(title, made);
}

function one(panel: Panel, period: Period): ComponentChild {
  switch (panel.type) {
    case 'stat': {
      const { label, value, unit, hint } = panel;
      const more = { ...(hint === undefined ? {} : { hint }), ...versus(panel, period.label) };
      return h(
        Card,
        null,
        h(Stat, { label, value: cell(value, value === null ? '' : unit), ...more }),
      );
    }
    case 'line':
    case 'bars': {
      return card(panel.title, chart(panel));
    }
    case 'stacked': {
      return card(panel.title, stacked(panel));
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

const isChart = ({ type }: Panel): boolean =>
  type === 'line' || type === 'bars' || type === 'stacked';

/** 続いている数字と、続いているグラフは、入るだけ横に並べる */
export function panelsOf(panels: readonly Panel[], period: Period): ComponentChild[] {
  const out: ComponentChild[] = [];
  let side: ComponentChild[] = [];
  let kind: 'stat' | 'chart' | null = null;
  const flush = (): void => {
    if (side.length > 1 || kind === 'stat')
      out.push(h(Grid, kind === 'chart' ? { column: 'l' } : null, side));
    else out.push(...side);
    side = [];
  };
  // oxlint-disable-next-line no-restricted-syntax -- 続いている同じ種類のものを、違うものが来るまで貯める
  for (const panel of panels) {
    const next = panel.type === 'stat' ? 'stat' : isChart(panel) ? 'chart' : null;
    if (next !== kind || next === null) flush();
    kind = next;
    side.push(one(panel, period));
  }
  flush();
  return out;
}
