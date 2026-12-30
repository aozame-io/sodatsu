import { describe, expect, test } from 'bun:test';

import type { Query } from '../src/bi/query.ts';
import { answer } from '../src/bi/run.ts';
import { DAY } from '../src/time.ts';
import { context, NOW, pulls, runs } from './bi.ts';

const ask = (query: Omit<Query, 'table'>, more: object = {}) =>
  answer([pulls, runs], { table: 'pulls', ...query }, { ...context, ...more });
/** 組の名前と、1 つ目の系列の値 */
const pairs = (query: Omit<Query, 'table'>, more: object = {}) => {
  const { groups, series } = ask(query, more);
  return groups.map(({ label }, i) => [label, series[0]?.values[i]]);
};
const count = { how: 'count' } as const;
const lines = { how: 'sum', column: 'lines' } as const;

describe('集計', () => {
  test('分けなければ、期間に合った行から 1 つの数を出す', () => {
    expect(pairs({ measure: count })).toEqual([['全部', 4]]);
    expect(pairs({ measure: lines })).toEqual([['全部', 460]]);
    expect(pairs({ measure: { how: 'mean', column: 'lines' } })).toEqual([['全部', 115]]);
    expect(pairs({ measure: { how: 'median', column: 'lines' } })).toEqual([['全部', 70]]);
    expect(pairs({ measure: { how: 'max', column: 'lines' } })).toEqual([['全部', 300]]);
    expect(pairs({ measure: { how: 'distinct', column: 'kind' } })).toEqual([['全部', 2]]);
  });
  test('割合は、分からない行を分母に入れない', () => {
    expect(ask({ measure: { how: 'share', column: 'passed' } })).toMatchObject({
      unit: '%',
      series: [{ values: [66.7] }],
    });
  });
  test('1 行も無ければ、件数と合計は 0、中央値は空にする', () => {
    const filters = [{ column: 'kind', is: 'eq', value: '無い種類' }] as const;
    expect(pairs({ measure: count, filters })).toEqual([['全部', 0]]);
    expect(pairs({ measure: lines, filters })).toEqual([['全部', 0]]);
    expect(pairs({ measure: { how: 'median', column: 'lines' }, filters })).toEqual([
      ['全部', null],
    ]);
  });
  test('期間を見ない、ほかの時刻の列で見る', () => {
    expect(pairs({ measure: count, time: null })).toEqual([['全部', 7]]);
    expect(pairs({ measure: count, time: 'created' })).toEqual([['全部', 5]]);
  });
  test('掘り下げの行の番号は、元の表の行を指す', () => {
    const { series, from, groups } = ask({ measure: count, by: 'kind' });
    const at = groups.findIndex(({ label }) => label === '直し');
    const rows = series[0]?.rows[at]?.map((row) => from.rows[row]?.[0]);
    expect(rows).toEqual([3, 4]);
  });
});

describe('分け方', () => {
  test('文字の列は、大きい順。order で変えられる', () => {
    expect(pairs({ measure: lines, by: 'kind' })).toEqual([
      ['機能', 400],
      ['直し', 60],
    ]);
    expect(pairs({ measure: lines, by: 'kind', order: 'small' })[0]).toEqual(['直し', 60]);
  });
  test('上限からあふれた組は、元の行から数え直して 1 つにまとめる', () => {
    const measure = { how: 'median', column: 'lines' } as const;
    expect(pairs({ measure, by: 'kind', limit: 1, time: null })).toEqual([
      ['機能', 300],
      ['そのほか（2）', 30],
    ]);
  });
  test('時刻の列は、何も無かった日も 0 で並べる', () => {
    const found = pairs({ measure: count, by: 'merged', every: 'day' });
    expect(found).toHaveLength(8);
    expect(found.at(-1)).toEqual(['12/28', 1]);
    expect(found.at(-2)).toEqual(['12/27', 2]);
    expect(found.at(-3)).toEqual(['12/26', 0]);
  });
  test('曜日ごとに重ねる', () => {
    const found = pairs({ measure: count, by: 'merged', every: 'weekday' });
    expect(found.map(([, value]) => value)).toEqual([1, 0, 0, 0, 1, 0, 2]);
  });
  test('月は、月の始まりで切る', () => {
    const found = pairs({ measure: count, by: 'created', every: 'month', time: null });
    expect(found).toEqual([['2026/12', 7]]);
  });
  test('数の列は、幅で区切る', () => {
    expect(pairs({ measure: count, by: 'lines', step: 100 })).toEqual([
      ['0〜100行', 2],
      ['100〜200行', 1],
      ['200〜300行', 0],
      ['300〜400行', 1],
    ]);
  });
  test('小さい幅でも、境目の値が隣にずれない', () => {
    const table = {
      ...pulls,
      columns: [{ id: 'n', title: 'n', type: 'number' as const }],
      time: undefined,
      rows: [[0.1], [0.2], [0.3], [0.7]],
    };
    const { time: _, ...plain } = table;
    const { groups, series } = answer(
      [plain],
      { table: 'pulls', measure: count, by: 'n', step: 0.1 },
      context,
    );
    expect(groups.map(({ value }, i) => [value, series[0]?.values[i]])).toEqual([
      [0.1, 1],
      [0.2, 1],
      [0.3, 1],
      [0.4, 0],
      [0.5, 0],
      [0.6, 0],
      [0.7, 1],
    ]);
  });
  test('値の無い行も、「なし」として残す', () => {
    const found = pairs({ measure: count, by: 'passed', time: null });
    expect(found).toContainEqual(['なし', 2]);
  });
  test('系列に分ける', () => {
    const { series } = ask({ measure: count, by: 'repo', split: 'kind' });
    expect(series.map(({ label, values }) => [label, values])).toEqual([
      ['機能', [2, 0]],
      ['直し', [1, 1]],
    ]);
  });
  test('いくつもの項目を、それぞれの単位で並べる', () => {
    const { series } = ask({ measure: count, more: [lines], by: 'kind' });
    expect(series.map(({ label, unit, values }) => [label, unit, values])).toEqual([
      ['件数', '件', [2, 2]],
      ['行数の合計', '行', [400, 60]],
    ]);
  });
});

describe('その前の期間', () => {
  test('同じ場所の日どうしを重ねる', () => {
    const { series } = ask({ measure: count, by: 'merged', every: 'day', compare: true });
    expect(series[1]?.before).toBe(true);
    // 8 日前は、この期間では 1 日前にあたる
    expect(series[1]?.values.at(-2)).toBe(1);
    expect(series[1]?.values.at(-3)).toBe(1);
  });
  test('その前にだけあった組も並べる', () => {
    const { series } = ask({ measure: lines, by: 'kind', compare: true });
    expect(series.map(({ values }) => values)).toEqual([
      [400, 60],
      [900, 50],
    ]);
  });
  test('データがそろっていなければ、比べずに訳を言う', () => {
    const { series, notes } = ask({ measure: count, compare: true }, { since: NOW - 8 * DAY });
    expect(series).toHaveLength(1);
    expect(notes).toEqual(['その前の7日のデータがそろっていないので、比べていない']);
  });
});

describe('絞り込み', () => {
  test('ボード全体の絞り込みは、同じ列のある表にだけ効く', () => {
    const filters = [{ column: 'kind', is: 'eq', value: '直し' }] as const;
    expect(pairs({ measure: count }, { filters })).toEqual([['全部', 2]]);
    const found = answer([pulls, runs], { table: 'runs', measure: count }, { ...context, filters });
    expect(found.count).toBe(5);
  });
  test('種類の違う値の絞り込みは、効かせない', () => {
    const filters = [{ column: 'number', is: 'eq', value: '1' }] as const;
    expect(pairs({ measure: count }, { filters })).toEqual([['全部', 4]]);
  });
  test('リポジトリで絞る', () => {
    expect(pairs({ measure: count }, { repo: 'a/y' })).toEqual([['全部', 1]]);
  });
  test('含む、含まない、どれか、空、以上、以下', () => {
    const by = (filter: NonNullable<Query['filters']>[number]) =>
      pairs({ measure: count, time: null, filters: [filter] })[0]?.[1];
    expect(by({ column: 'kind', is: 'has', value: '機' })).toBe(3);
    expect(by({ column: 'kind', is: 'lacks', value: '機' })).toBe(4);
    expect(by({ column: 'kind', is: 'in', value: ['直し', '文書'] })).toBe(4);
    expect(by({ column: 'passed', is: 'empty' })).toBe(2);
    expect(by({ column: 'lines', is: 'least', value: 300 })).toBe(2);
    expect(by({ column: 'lines', is: 'over', value: 300 })).toBe(1);
    expect(by({ column: 'lines', is: 'most', value: 20 })).toBe(2);
  });
  test('無い列で絞ると、黙って全部を数えずに断る', () => {
    expect(() =>
      ask({ measure: count, filters: [{ column: 'gone', is: 'eq', value: 1 }] }),
    ).toThrow('「gone」という列は無い');
  });
});
