import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { branches, build, type Config, cycleTime } from '../src/index.ts';
import { elapsed, steps } from '../src/time.ts';
import { fakeGitHub, type FakeRepo, NOW } from './fakeGitHub.ts';
import { must } from './must.ts';

const made: string[] = [];
afterAll(() => Promise.all(made.map((dir) => rm(dir, { recursive: true }))));
async function read(repo: FakeRepo, config: Partial<Config>) {
  const cache = await mkdtemp(join(tmpdir(), 'sodatsu-hours-'));
  made.push(cache);
  const report = await build(
    { repos: ['acme/web'], bucket: 'hour', ...config },
    { api: fakeGitHub({ 'acme/web': repo }).api, now: NOW, cache },
  );
  expect(report.failures).toEqual([]);
  const page = must(report.pages[0]);
  const panels = page.sections[0]?.panels ?? [];
  return { page, stats: panels.flatMap((p) => (p.type === 'stat' ? [[p.label, p.value]] : [])) };
}

describe('働く時間', () => {
  const at = (text: string): number => Date.parse(`${text}+09:00`);
  const work = { from: 9, to: 18 };

  test('夜と週末を除く', () => {
    // 2026-06-05 は金曜
    expect(elapsed(at('2026-06-05T17:00:00'), at('2026-06-08T10:00:00'), 9, work) / 3_600_000).toBe(
      2,
    );
    expect(elapsed(at('2026-06-05T20:00:00'), at('2026-06-07T12:00:00'), 9, work)).toBe(0);
    expect(elapsed(at('2026-06-05T10:00:00'), at('2026-06-05T10:30:00'), 9, work) / 60_000).toBe(
      30,
    );
    expect(
      elapsed(at('2026-06-06T10:00:00'), at('2026-06-06T12:00:00'), 9, { ...work, days: [6] }) /
        3_600_000,
    ).toBe(2);
  });

  test('決めなければ、そのままの長さ。逆さまなら 0', () => {
    expect(elapsed(0, 1000, 9)).toBe(1000);
    expect(elapsed(1000, 0, 9)).toBe(0);
  });

  test('途中で切っても、足すと同じになる', () => {
    const [a, b] = [at('2026-06-03T07:13:00'), at('2026-06-16T21:40:00')];
    const cuts = steps(a, b - 1, 5_555_555);
    const sums = cuts.map((cut) => elapsed(a, cut, 9, work) + elapsed(cut, b, 9, work));
    expect(new Set(sums)).toEqual(new Set([elapsed(a, b, 9, work)]));
  });

  test('サイクルタイムに効き、ページにそう書く', async () => {
    // NOW は 2026-06-10（水）の 0 時 UTC、日本の 9 時
    const repo: FakeRepo = { pulls: [{ title: '✨ 足す', opened: 22, merged: 2 }] };
    const config: Partial<Config> = {
      repos: [{ repo: 'acme/web', workHours: work }],
      tz: 9,
      plugins: [cycleTime],
    };
    const { page, stats } = await read(repo, { ...config, audience: 'internal' });
    // 火曜の 10 時から 18 時まで
    expect(stats[0]).toEqual(['サイクルタイム', 8]);
    expect(page.notes.join(',')).toContain('月火水木金の 9 時から 18 時');
    // 1 人のリポジトリでは、その人の働く時間になる。公開のレポートには書かない
    const open = await read(repo, config);
    expect(open.stats).toEqual(stats);
    expect(open.page.notes.join(',')).toContain('設定した働く時間だけで数えた');
    expect(open.page.notes.join(',')).not.toContain('18 時');
  });

  test('逆さまの設定では止まる', async () => {
    await expect(
      read({}, { repos: [{ repo: 'acme/web', workHours: { from: 18, to: 9 } }] }),
    ).rejects.toThrow('workHours');
  });
});

test('ブランチは、残りもの、開いている PR のもの、止まっているものに分ける。名前は出さない', async () => {
  const branch = (name: string, sha: string) => ({ name, commit: { sha } });
  const { page, stats } = await read(
    {
      pulls: [
        { title: '✨ 足す', opened: 9, merged: 5 },
        { title: '✨ 足す', opened: 9, merged: 5 },
      ],
      more: {
        branches: [
          branch('main', 'x'),
          branch('himitsu', 'web-head-1'),
          branch('himitsu2', 'old-1'),
          branch('himitsu3', 'new-1'),
        ],
      },
    },
    { plugins: [branches] },
  );
  expect(stats).toEqual([
    ['ブランチ', 3],
    ['PR が入ったのに残っている', 1],
    ['PR が無く、止まっている', 1],
  ]);
  expect(JSON.stringify(page)).not.toContain('himitsu');
});
