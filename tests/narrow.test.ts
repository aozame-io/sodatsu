import { describe, expect, test } from 'bun:test';

import type { Filter } from '../src/bi/query.ts';
import type { Table } from '../src/bi/table.ts';
import { HOUR } from '../src/time.ts';
import { narrowScreen, reachOf, splitFor } from '../src/view/narrow.ts';
import type { Rows, RunRow } from '../src/view/rows.ts';
import { type Screen, screenOf } from '../src/view/screen.ts';
import { termOf } from '../src/view/term.ts';
import { readView } from '../src/view/view.ts';
import { choices, NOW, period, pull, rowsOf } from './rows.ts';

const term = termOf(NOW, 24);
const web = 'acme/web';
const api = 'acme/api';
const run = (repo: string, of: number | null, minutes: number, ok = true): RunRow => ({
  repo,
  start: NOW - 2 * HOUR,
  minutes,
  ok,
  once: true,
  pull: of,
});
/** 番号の 1 は、どちらのリポジトリにもある */
const rows: Rows = rowsOf({
  repo: null,
  pulls: [
    pull(1, 1, { wait: 10 }),
    pull(2, 2, { wait: 30, viewpoint: 'テスト', firstPass: false }),
    pull(1, 3, { id: 3, repo: api, wait: 500 }),
  ],
  pullRuns: [run(web, 1, 4), run(web, 2, 20), run(api, 3, 9), run(web, null, 99)],
  mainRuns: [run(web, 1, 5), run(api, 3, 5, false)],
});
const pulls: Table = {
  id: 'pulls',
  title: 'PR',
  about: '',
  columns: [
    { id: 'repo', title: 'リポジトリ', type: 'text' },
    { id: 'number', title: '番号', type: 'number' },
    { id: 'ai', title: 'AI', type: 'flag' },
    { id: 'wait', title: 'マージまで', type: 'number' },
  ],
  rows: [
    [web, 1, true, 10],
    [web, 2, false, 30],
    [api, 1, true, 500],
  ],
};
const base = (from: Rows, members: Screen['members'] = [], tables = [pulls]): Screen =>
  screenOf(from, period, readView({}, choices), choices, {}, [], 0, members, tables);
const all = base(
  rows,
  [web, api].map((repo) => ({ ...base({ ...rows, repo }), repo })),
);
const byAi: Filter = { column: 'ai', is: 'eq', value: true };
const byRepo: Filter = { column: 'repo', is: 'in', value: [api] };
const sides = (screen: Screen, id: 'wait' | 'merged' | 'ciTime' | 'mainFail') =>
  screen.numbers[term.key]?.[id].last;

describe('ボード全体の絞り込みを、前からある数字に効かせる', () => {
  test('PR の列で絞ると、残った PR と、その CI だけで数え直す。番号が同じほかのリポジトリと混ざらない', () => {
    const got = narrowScreen(all, [byAi], term);
    expect(got.rows?.pulls.map(({ id }) => id)).toEqual([1, 3]);
    expect(sides(got, 'merged')).toEqual({ value: 2, count: 2 });
    expect(sides(got, 'wait')).toEqual({ value: 255, count: 2 });
    expect(sides(got, 'ciTime')).toEqual({ value: 6.5, count: 2 });
    expect(got.viewpoints.map(({ name }) => name)).toEqual(['機能']);
  });

  test('リポジトリごとの数字も、絞った PR で数え直す', () => {
    const [first, second] = narrowScreen(all, [byAi], term).members;
    expect(first === undefined ? null : sides(first, 'merged')?.value).toBe(1);
    expect(second === undefined ? null : sides(second, 'merged')?.value).toBe(1);
  });

  test('リポジトリで絞ると、既定ブランチの CI も数え直し、ほかのリポジトリは並ばない', () => {
    const got = narrowScreen(all, [byRepo], term);
    expect(sides(got, 'mainFail')).toEqual({ value: 100, count: 1 });
    expect(got.members.map(({ repo }) => repo)).toEqual([api]);
  });

  test('1 つのリポジトリのページでは、表に repo の列が無くても絞れる', () => {
    const { columns, rows: list } = pulls;
    const own = {
      ...pulls,
      columns: columns.slice(1),
      rows: list.slice(0, 2).map((row) => row.slice(1)),
    };
    const one = base({ ...rows, repo: web, pulls: rows.pulls.slice(0, 2) }, [], [own]);
    expect(sides(narrowScreen(one, [byAi], term), 'merged')?.value).toBe(1);
    expect(splitFor('mainFail', one, [byAi]).misses).toEqual([byAi]);
  });

  test('元の画面は変えず、絞り込みが無ければ、そのまま返す', () => {
    narrowScreen(all, [byAi], term);
    expect(sides(all, 'merged')?.value).toBe(3);
    expect(narrowScreen(all, [], term)).toBe(all);
  });
});

describe('効かない絞り込み', () => {
  const byLabel: Filter = { column: 'label', is: 'eq', value: 'bug' };
  // open-pulls の wait は、待っているものの名前。pulls の wait は分
  const byWait: Filter = { column: 'wait', is: 'eq', value: 'レビュー' };
  const nothing: Filter = { column: 'ai', is: 'in', value: [] };

  test('パネルごとに、効くものと効かないものを分ける', () => {
    const filters = [byAi, byRepo, byLabel, byWait, nothing];
    expect(splitFor('wait:chart', all, filters)).toEqual({
      works: [byAi, byRepo],
      misses: [byLabel, byWait],
    });
    expect(splitFor('mainFail', all, filters).works).toEqual([byRepo]);
    expect(splitFor('report:stalls', all, filters).misses).toEqual([byAi, byRepo, byLabel, byWait]);
  });

  test('CI の回を数えるものが並ぶ「変わった所」は、リポジトリでだけ絞れる', () => {
    expect(reachOf('changes')).toBe('repo');
    expect(reachOf('falls')).toBe('pull');
    expect(reachOf('text:memo')).toBe('none');
  });
});
