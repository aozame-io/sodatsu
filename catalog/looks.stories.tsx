import type { Meta, StoryObj } from '@soroe/soroe';

import { answer } from '../src/bi/answer.ts';
import { askedFor, type LookId } from '../src/bi/look.ts';
import type { Query } from '../src/bi/query.ts';
import type { LookStyle } from '../src/bi/style.ts';
import type { Table } from '../src/bi/table.ts';
import { Look } from '../src/client/looks.tsx';
import { DAY } from '../src/time.ts';
import { type Happened, happenedBy } from '../src/view/events.ts';
import { dayText, termOf } from '../src/view/term.ts';
import { LONG, NOW, PULLS_TABLE, SINCE } from './sample.ts';

type Props = {
  look: LookId;
  query: Query;
  style?: LookStyle;
  table?: Table;
  days?: number;
  happened?: readonly Happened[];
};
/** 作り物の PR の表に、本物と同じ道すじで問い合わせて描く */
function Drawn({ look, query, style, table = PULLS_TABLE, days = 28, happened }: Props) {
  const asked = askedFor(look, query);
  const got = answer([table], asked, {
    term: termOf(NOW, days * 24),
    tz: 9,
    since: SINCE,
    ...(look === 'number' || look === 'table' ? { beside: true as const } : {}),
  });
  return (
    <Look
      look={look}
      answer={got}
      query={asked}
      style={style}
      title="PR"
      source={{ table }}
      happened={happened}
    />
  );
}

/** ボードのパネルで選べる、18 の見せ方。答えに合わないときは、描かずに理由を言う。 */
const meta = { title: 'ボード/グラフと表', component: Drawn } satisfies Meta<typeof Drawn>;
export default meta;
type Story = StoryObj<typeof meta>;

const count = { how: 'count' } as const;
const table = 'pulls';
const byKind: Query = { table, measure: count, by: 'kind' };
const byDay: Query = { table, measure: count, by: 'created' };
const wait: Query = { table, measure: { how: 'median', column: 'wait' }, by: 'created' };

export const 数字: Story = {
  args: { look: 'number', query: byDay, days: 7, style: { better: 'up', goal: 20 } },
};
export const メーター: Story = {
  args: {
    look: 'gauge',
    query: { table, measure: { how: 'share', column: 'first' } },
    style: {
      goal: 80,
      levels: [
        { from: 0, label: '低い', tone: 'danger' },
        { from: 60, label: 'まずまず', tone: 'warning' },
        { from: 80, label: '良い', tone: 'success' },
      ],
    },
  },
};
export const 折れ線: Story = {
  args: { look: 'line', query: wait, style: { goal: 120, trend: true } },
};
export const 出来事の印: Story = {
  args: {
    look: 'line',
    query: byDay,
    happened: happenedBy([{ day: dayText(NOW - 12 * DAY, 9), title: 'レビューの決まりを変えた' }], {
      now: NOW,
      tz: 9,
    }),
  },
};
export const 面: Story = { args: { look: 'area', query: byDay } };
export const 棒: Story = { args: { look: 'bar', query: byKind } };
export const 積み上げ: Story = {
  args: { look: 'stacked', query: { ...byDay, every: 'week', split: 'kind' } },
};
export const 割合の棒: Story = {
  args: { look: 'share', query: { ...byDay, every: 'week', split: 'first' } },
};
export const ランキング: Story = { args: { look: 'rank', query: byKind } };
export const 円: Story = { args: { look: 'donut', query: byKind } };
export const 面積: Story = {
  args: { look: 'treemap', query: { ...byKind, measure: { how: 'sum', column: 'lines' } } },
};
export const じょうご: Story = { args: { look: 'funnel', query: { ...byKind, order: 'big' } } };
export const 色の濃さ: Story = {
  args: { look: 'heatmap', query: { ...byDay, every: 'weekday', split: 'kind' } },
};
export const 散らばり: Story = {
  args: { look: 'histogram', query: { table, measure: count }, style: { x: 'lines' } },
};
export const 箱ひげ図: Story = {
  args: { look: 'box', query: byKind, style: { x: 'wait', log: true } },
};
export const 増減の内訳: Story = { args: { look: 'waterfall', query: byKind, days: 14 } };
export const 棒に平均の線: Story = {
  args: { look: 'bar', query: { ...byDay, every: 'day' }, style: { average: 7 } },
};
export const 積み上げに合計の線: Story = {
  args: {
    look: 'stacked',
    query: { ...byDay, every: 'day', split: 'kind' },
    style: { average: 7 },
  },
};
export const 散布図: Story = {
  args: { look: 'scatter', query: { table, measure: count }, style: { x: 'lines', y: 'wait' } },
};
export const 表: Story = { args: { look: 'table', query: byKind } };
export const 一覧: Story = { args: { look: 'rows', query: { table, measure: count } } };

export const 数字が0: Story = {
  name: '数字が 0',
  args: {
    look: 'number',
    query: { ...byDay, filters: [{ column: 'title', is: 'eq', value: '無い題名' }] },
  },
};
export const データなし: Story = {
  args: { look: 'bar', query: byKind, table: { ...PULLS_TABLE, rows: [] } },
};
export const 長い名前: Story = {
  args: {
    look: 'rank',
    query: {
      table,
      measure: { how: 'max', column: 'wait' },
      by: 'title',
      filters: [{ column: 'title', is: 'in', value: [LONG, '検索の機能', '一覧の修正'] }],
    },
  },
};
export const 長い名前スマホ: Story = {
  ...長い名前,
  name: '長い名前（スマホの幅）',
  globals: { viewport: { value: '360-780', isRotated: false } },
};
/** 中央値は、足しても全体の数字にならない */
export const 合わない見せ方: Story = {
  args: { look: 'donut', query: { ...wait, by: 'kind' } },
};
