import { expect, test } from 'bun:test';

import type { FakePull } from './fakeGitHub.ts';
import { run, stat } from './run.ts';

const pull = (over: Partial<FakePull>): FakePull => ({
  title: '足す',
  opened: 5,
  merged: 4,
  ...over,
});
const pulls = [
  pull({ labels: ['release'] }),
  pull({}),
  pull({ mergedBy: 'Bot' }),
  pull({ mergedBy: null }),
];

test('ラベルを決めていなければ、人のアカウントのマージを、人がしたとは言わない', async () => {
  const { report } = await run({ 'acme/web': { pulls } });
  const [page] = report.pages;
  expect(stat(page, '人がマージした PR')).toBeUndefined();
  expect(stat(page, '人のアカウントがマージした PR')).toBe(2);
  expect(stat(page, 'ボットがマージした PR')).toBe(1);
  expect(stat(page, 'だれがマージしたか分からない PR')).toBe(1);
});

test('ラベルを決めてあれば、人とそれ以外に分ける', async () => {
  const { report } = await run(
    { 'acme/web': { pulls } },
    { repos: [{ repo: 'acme/web', humanMergeLabel: 'release' }] },
  );
  const [page] = report.pages;
  expect(stat(page, '人がマージした PR')).toBe(1);
  expect(stat(page, 'ボットや AI がマージした PR')).toBe(3);
  expect(stat(page, 'だれがマージしたか分からない PR')).toBeUndefined();
});

test('まとめの表は、ラベルの無いリポジトリの人の数を 0 にせず、直しの割合を設定の名前に頼らない', async () => {
  const fixes = [pull({ title: '表示を直す' }), pull({}), pull({}), pull({})];
  const { report } = await run(
    { 'acme/web': { pulls }, 'acme/api': { pulls: fixes } },
    {
      repos: [
        { repo: 'acme/web', humanMergeLabel: 'release' },
        {
          repo: 'acme/api',
          investments: [
            { name: '不具合', kind: '直し', title: /直す/u },
            { name: '新しいもの', kind: '機能', title: /足す/u },
          ],
        },
      ],
    },
  );
  const rows = (plugin: string) => {
    const panel = report.overview?.sections.find((s) => s.plugin === plugin)?.panels[0];
    return panel?.type === 'table' ? panel.rows : [];
  };
  expect(rows('people').map((row) => row.slice(0, 5))).toEqual([
    ['acme/web', 1, 3, 0, 0],
    ['acme/api', null, 0, 4, 0],
    ['全体', 1, 3, 4, 0],
  ]);
  expect(rows('velocity').find(([name]) => name === 'acme/api')?.[3]).toBe('25（4）');
});
