import { describe, expect, test } from 'bun:test';

import type { FilterField } from '@najimu/ui/preact';

import { answer } from '../src/bi/answer.ts';
import { narrowed } from '../src/bi/filter.ts';
import type { Filter, Query } from '../src/bi/query.ts';
import { fromBar, toBar } from '../src/client/barFilters.ts';
import { filtersOf, openedOf } from '../src/client/opened.ts';
import { context, pulls } from './bi.ts';

const fields: FilterField[] = [
  { id: 'kind', title: '種類', filter: [{ id: '"機能"', title: '機能' }] },
  { id: 'passed', title: '一発で通った', filter: [{ id: 'true', title: 'はい' }] },
  { id: 'lines', title: '行数', filter: 'number' },
  { id: 'title', title: '題名', filter: 'text' },
];

describe('ボード全体の絞り込みの欄', () => {
  test('残した条件を欄に入れて戻すと、同じ条件になる', () => {
    const filters: Filter[] = [
      { column: 'kind', is: 'in', value: ['機能', '引用"符', null] },
      { column: 'passed', is: 'in', value: [true, null] },
      { column: 'lines', is: 'over', value: 10 },
      { column: 'lines', is: 'under', value: 20 },
      { column: 'title', is: 'has', value: '検索' },
    ];
    const { bar, others } = toBar(filters, fields);
    expect(others).toEqual([]);
    expect(fromBar(bar)).toEqual(filters);
  });
  test('欄に入らない条件は、捨てずに分ける', () => {
    const filters: Filter[] = [
      { column: 'kind', is: 'not', value: '機能' },
      { column: 'merged', is: 'over', value: 1 },
    ];
    expect(toBar(filters, fields)).toEqual({ bar: {}, others: filters });
  });
});

describe('グラフから絞る', () => {
  const ask = (query: Omit<Query, 'table'>) =>
    answer([pulls], { table: 'pulls', ...query }, context);
  /** 組で絞ると、押した組と同じ行だけが残る */
  const same = (query: Omit<Query, 'table'>): void => {
    const got = ask(query);
    const at = got.from.columns.findIndex(({ id }) => id === query.by);
    got.groups.forEach((group, i) => {
      const rows = got.series[0]?.rows[i] ?? [];
      if (rows.length === 0 || group.rest === true) return;
      expect(openedOf(got, rows).group).toEqual(group);
      const values = rows.map((row) => got.from.rows[row]?.[at] ?? null);
      const again = ask({ ...query, filters: filtersOf(got.by, group, values) });
      expect(again.series.flatMap((one) => one.rows.flat())).toEqual(rows);
    });
  };
  test('文字、はい・いいえ、日、数の区切りの、どの組でも', () => {
    const measure = { how: 'count' } as const;
    same({ measure, by: 'kind' });
    same({ measure, by: 'passed' });
    same({ measure, by: 'merged', every: 'day' });
    same({ measure, by: 'lines', step: 20 });
  });
  test('曜日で重ねた組は、1 つの条件に書けないので、絞らない', () => {
    const got = ask({ measure: { how: 'count' }, by: 'merged', every: 'weekday' });
    expect(filtersOf(got.by, got.groups[0] ?? null, [])).toEqual([]);
  });
  test('同じ列の前の条件は、新しいほうに替わる', () => {
    const old: Filter = { column: 'kind', is: 'in', value: ['機能', '直し'] };
    const other: Filter = { column: 'lines', is: 'over', value: 1 };
    const more: Filter = { column: 'kind', is: 'in', value: ['機能'] };
    expect(narrowed([old, other], [more])).toEqual([other, more]);
  });
});
