/** 題名に印の無いリポジトリで、機能と直しを数える */
import { describe, expect, test } from 'bun:test';

import {
  agentPulls,
  delivery,
  type Investment,
  output,
  type Plugin,
  releaseContents,
  rework,
  size,
} from '../src/index.ts';
import { ago } from './fakeGitHub.ts';
import { page, panelsOf, rows, stat } from './page.ts';
import { run } from './run.ts';

const pulls = [
  { title: 'グラフを足す', opened: 60, merged: 50 },
  { title: '字切れを直す', opened: 29, merged: 28 },
];
const releases = [30, 10].map((hours) => ({
  tag_name: `v${hours}`,
  published_at: ago(hours),
  draft: false,
  prerelease: false,
  body: '',
  assets: [],
}));
const own: Investment[] = [
  { name: '不具合の直し', title: /直す/u, kind: '直し' },
  { name: '部品と機能', title: /足す/u, kind: '機能' },
];
const read = (plugin: Plugin, investments?: Investment[]) =>
  page(
    { pulls, releases: [30, 10] },
    plugin,
    { releases },
    {
      bucket: 'hour',
      repos: [{ repo: 'acme/web', ...(investments === undefined ? {} : { investments }) }],
    },
  );
const hint = (got: Awaited<ReturnType<typeof read>>, label: string): string => {
  const found = panelsOf(got).find((p) => p.type === 'stat' && p.label === label);
  return found?.type === 'stat' ? (found.hint ?? '') : '';
};

describe('機能と直しの見分け', () => {
  test('手がかりが 1 本にも無ければ、0 ではなく、見分けられないと出す', async () => {
    const untold = '見分けられない';
    expect(hint(await read(output), 'マージした PR')).toContain(untold);
    const again = await read(rework);
    expect(stat(again, '直しの PR')).toBeNull();
    expect(hint(again, '直しの PR')).toContain(untold);
    const released = await read(releaseContents);
    expect(stat(released, '出してから 3 時間の、直しの割合')).toBeNull();
    expect(rows(released, 'リリースごと').map((row) => row.slice(2, 5))).toEqual([
      [1, null, null],
      [1, null, null],
    ]);
    const shipped = await read(delivery);
    expect(stat(shipped, 'やり直しのデプロイ')).toBeNull();
    expect(hint(shipped, 'やり直しのデプロイ')).toContain(untold);
    expect(rows(await read(size), 'PR の重さ')[0]?.slice(1, 5)).toEqual([2, null, null, null]);
    expect(hint(await read(agentPulls), 'テストも一緒に変えた PR')).toContain(untold);
  });

  test('設定の kind で、どの指標も同じように数える', async () => {
    expect(hint(await read(output, own), 'マージした PR')).toContain('機能 1、直し 1。');
    expect(stat(await read(rework, own), '直しの PR')).toBe(50);
    const released = await read(releaseContents, own);
    expect(stat(released, '出してから 3 時間の、直しの割合')).toBe(100);
    expect(rows(released, 'リリースごと').map((row) => row.slice(2, 5))).toEqual([
      [1, 0, 1],
      [1, 1, 0],
    ]);
    expect(stat(await read(delivery, own), 'やり直しのデプロイ')).toBe(100);
    expect(rows(await read(size, own), 'PR の重さ')[0]?.slice(1, 5)).toEqual([2, 1, 1, 0]);
    expect(hint(await read(agentPulls, own), 'テストも一緒に変えた PR')).toContain('2 本');
  });

  test('一部だけ見分けられないときは、その本数を書く', async () => {
    const got = await read(output, own.slice(0, 1));
    expect(hint(got, 'マージした PR')).toContain('機能 0、直し 1、見分けられない 1。');
  });

  test('まとめのページでは、見分けられないリポジトリを、直しの割合に混ぜない', async () => {
    const { report } = await run(
      { 'acme/web': { pulls }, 'acme/api': { pulls: [{ title: '🐛 a', opened: 9, merged: 8 }] } },
      { plugins: [output] },
    );
    const table = report.overview?.sections
      .flatMap((section) => [...section.panels])
      .find((p) => p.type === 'table');
    expect(table?.type === 'table' ? table.rows.map((row) => row[2]) : []).toEqual([
      null,
      '100（1）',
      '100（1）',
    ]);
  });
});
