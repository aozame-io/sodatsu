import { describe, expect, test } from 'bun:test';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { pauseAfter, pauseFailed } from '../src/client/useLive.ts';
import { write } from '../src/index.ts';
import { rec } from '../src/json.ts';
import { EVERY, type LiveAnswer, type Settings } from '../src/live/state.ts';
import { wranglerOf, writeLive } from '../src/live/write.ts';
import { PUBLIC } from './liveWorker.ts';
import { run, web } from './run.ts';
import { temp } from './temp.ts';

describe('書き出すもの', () => {
  test('レポートと Worker と設定を書く。設定に鍵は入らない', async () => {
    const { report } = await run({ 'acme/web': web });
    const out = await temp();
    await writeLive(report, out, {
      name: 'my-dash',
      wrangler: { routes: ['x.example.com'], main: 'evil.js' },
    });
    const names = await readdir(out);
    expect(names.toSorted()).toEqual(['site', 'worker.js', 'wrangler.jsonc']);
    const text = await readFile(join(out, 'wrangler.jsonc'), 'utf8');
    const config = rec(JSON.parse(text.slice(text.indexOf('\n'))));
    expect(config).toMatchObject({
      name: 'my-dash',
      main: 'worker.js',
      routes: ['x.example.com'],
      assets: { directory: 'site', run_worker_first: false },
      vars: { SETTINGS: { audience: 'public', repos: ['acme/web'], access: null } },
    });
    const page = await readFile(join(out, 'site/index.html'), 'utf8');
    expect(page).toContain('"live":true');
    const script = await readFile(join(out, 'worker.js'), 'utf8');
    expect(script).toContain('MIT License');
    expect(script).not.toMatch(/from\s*["']node:/u);
    // 作り直しても、前のものを置き換えるだけ
    await writeLive(report, out, {});
  });

  test('ふつうのレポートは、いまの状況を読みに行かない', async () => {
    const { report } = await run({ 'acme/web': web });
    const out = await temp();
    await write(report, out);
    expect(await readFile(join(out, 'index.html'), 'utf8')).toContain('"live":false');
  });

  test('内側向けは、ファイルも Worker を通す。設定で外せない', () => {
    const settings: Settings = { ...PUBLIC, audience: 'internal' };
    const wrangler = { assets: { run_worker_first: false }, vars: { SETTINGS: PUBLIC } };
    expect(wranglerOf(settings, { wrangler })).toMatchObject({
      assets: { run_worker_first: true },
      vars: { SETTINGS: settings },
    });
  });

  test.each([{ name: 'My Dash' }, { access: { team: 'evil.example.com/x', aud: 'a' } }])(
    '読めない設定は断る %#',
    async (config) => {
      const { report } = await run({ 'acme/web': web });
      await expect(writeLive(report, await temp(), config)).rejects.toThrow('live の');
    },
  );
});

describe('画面が読む間隔', () => {
  const answer = (at: number | null): LiveAnswer => ({
    at,
    now: 1_000_000,
    failedAt: null,
    repos: [],
    report: 0,
  });
  test('いつも 15 秒より長く、75 秒より短い', () => {
    const pauses = [null, 0, 940_000, 999_000, 1_000_000, 2_000_000].flatMap((at) =>
      [0, 0.5, 1].map((spread) => pauseAfter(answer(at), spread)),
    );
    expect(Math.min(...pauses)).toBeGreaterThan(15_000);
    expect(Math.max(...pauses)).toBeLessThanOrEqual(75_000);
  });
  test('続けて読めなければ、間を延ばす', () => {
    expect([1, 2, 3, 20].map((times) => pauseFailed(times, 0) / EVERY)).toEqual([1, 2, 4, 10]);
  });
});
