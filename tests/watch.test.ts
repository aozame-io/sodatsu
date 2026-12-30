import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';

import type { Table } from '../src/bi/table.ts';
import { build, type Config } from '../src/index.ts';
import { digest } from '../src/render/digest.ts';
import { type Watch, watched, wrongWatch } from '../src/watch.ts';
import { fakeGitHub, NOW } from './fakeGitHub.ts';
import { must } from './must.ts';
import { temp } from './temp.ts';

const HOUR = 3_600_000;
const table: Table = {
  id: 'jobs',
  title: 'ジョブ',
  about: '',
  time: 'at',
  columns: [
    { id: 'at', title: '時刻', type: 'time' },
    { id: 'name', title: '名前', type: 'text' },
    { id: 'minutes', title: '時間', type: 'number', unit: '分' },
  ],
  rows: [
    [NOW - HOUR, 'build', 12],
    [NOW - HOUR, 'test', 5],
    [NOW - 2 * HOUR, 'deploy', 90],
    [NOW - 30 * HOUR, 'test', 500],
  ],
};
const count: Watch['query'] = { table: 'jobs', measure: { how: 'count' } };
const by: Watch['query'] = {
  table: 'jobs',
  measure: { how: 'max', column: 'minutes' },
  by: 'name',
};
const see = (watch: Omit<Watch, 'title'>, tables = [table], known = ['jobs']) =>
  watched([{ title: '数', ...watch }], tables, {
    now: NOW,
    tz: 0,
    hours: 24,
    since: 0,
    known: new Set(known),
  }).findings.map(({ text }) => text);

describe('見張り', () => {
  test('越えたときと下回ったときだけ言う。ちょうどでは言わない', () => {
    expect(see({ query: count, over: 2 })).toEqual([
      '「数」が 3件で、決めた 2件を越えている（直近24時間）',
    ]);
    expect(see({ query: count, over: 3 })).toEqual([]);
    expect(see({ query: count, under: 3 })).toEqual([]);
    expect(see({ query: count, under: 4 })).toEqual([
      '「数」が 3件で、決めた 4件を下回っている（直近24時間）',
    ]);
    expect(see({ query: count, over: 3, hours: 48 })).toHaveLength(1);
    expect(see({ query: { ...count, time: null }, over: 3 })[0]).toContain('（いま）');
  });

  test('分けると、越えた組を大きい順に並べる', () => {
    expect(see({ query: by, over: 10 })).toEqual([
      '「数」で、決めた 10分を越えている: deploy 1時間30分、build 12分（直近24時間）',
    ]);
  });

  test('0 件は下回ったと言い、値の無い中央値は言わない', () => {
    const none = [{ ...table, rows: [] }];
    expect(see({ query: count, under: 1 }, none)).toHaveLength(1);
    const median = { ...count, measure: { how: 'median' as const, column: 'minutes' } };
    expect(see({ query: median, under: 1 }, none)).toEqual([]);
  });

  test('ほかのリポジトリにだけある表なら黙り、どこにも無ければ、数えられなかったと言う', () => {
    expect(see({ query: count, over: 0 }, [])).toEqual([]);
    expect(see({ query: count, over: 0 }, [], [])[0]).toContain('数えられなかった');
  });

  test.each([
    [{ query: count }, 'どちらか 1 つ'],
    [{ query: count, over: 1, under: 0 }, 'どちらか 1 つ'],
    [{ query: { ...count, split: 'name' }, over: 1 }, '1 つの数'],
    [{ query: count, over: 1, hours: 0 }, 'hours'],
    [{ query: { ...count, tabel: 'x' }, over: 1 }, 'tabel'],
    [{ title: '', query: count, over: 1 }, 'title'],
  ])('間違いを、順番で伝える: %j', (wrong, message) => {
    const text = wrongWatch([
      { title: 'よい', query: count, over: 1 },
      { title: 'x', ...wrong },
    ]);
    expect(text).toStartWith('watch の 2 番目: ');
    expect(text).toContain(message);
  });
});

test('知らせの先頭に載り、まとめではリポジトリの名前が付く。公開向けでは止まる', async () => {
  const file = join(await temp(), 'costs.csv');
  await Bun.write(file, 'date,cost\n2026-06-09,100');
  const run = async (more: Partial<Config> = {}) =>
    build(
      {
        audience: 'internal',
        repos: [{ repo: 'acme/web', tables: [{ id: 'costs', file }] }, 'acme/api'],
        plugins: [],
        watch: [
          {
            title: '費用',
            query: { table: 'file:costs', measure: { how: 'sum', column: 'cost' } },
            over: 50,
            hours: 168,
          },
        ],
        ...more,
      },
      {
        api: fakeGitHub({ 'acme/web': {}, 'acme/api': {} }).api,
        now: NOW,
        cache: await temp(),
      },
    );
  const report = await run();
  const text = digest(report, must(report.overview ?? undefined));
  expect(text).toContain(
    '・acme/web 線を越えた: 「費用」が 100で、決めた 50を越えている（直近7日）',
  );
  expect(text).not.toContain('acme/api');
  expect(report.overview?.screen?.crossed).toHaveLength(1);
  expect(report.pages.map(({ screen }) => screen?.crossed?.length ?? 0)).toEqual([1, 0]);
  await expect(run({ audience: 'public' })).rejects.toThrow('watch は');
});
