import { describe, expect, test } from 'bun:test';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { build } from '../src/build.ts';
import { exportData, HEAVY, type Manifest } from '../src/data/export.ts';
import { type Api, ApiError, RateLimitError } from '../src/github/client.ts';
import { ago, fakeGitHub, NOW } from './fakeGitHub.ts';
import { open, pulls, only } from './openData.ts';
import { temp } from './temp.ts';

describe('書き出し', () => {
  const read = async (dir: string, name: string) => readFile(join(dir, 'acme--web', name), 'utf8');
  const rows = async (dir: string, name: string) => {
    const allGot = await read(dir, name);
    return allGot
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as Record<string, unknown>);
  };

  test('種類ごとの JSON Lines。時刻は ISO 8601、CI には PR の番号が付く', async () => {
    const out = await temp();
    const { data } = await open({ pulls: pulls(2, { main: 'success' }) });
    const { manifest } = await exportData(data, out, { skip: HEAVY, now: NOW });
    expect(await rows(out, 'pulls.jsonl')).toMatchObject([
      { number: 1, createdAt: ago(3) },
      { number: 2 },
    ]);
    const runs = await rows(out, 'runs.jsonl');
    expect(runs.map(({ event, pull }) => [event, pull])).toEqual([
      ['pull_request', 1],
      ['push', null],
      ['pull_request', 2],
      ['push', null],
    ]);
    expect(runs.map(({ pullBy }) => pullBy)).toEqual(['sha', null, 'sha', null]);
    expect(manifest).toMatchObject({
      complete: true,
      skipped: ['jobs', 'failures', 'commitFiles'],
    });
    // 読んだうえで無かったものは、空のファイルになる
    expect(await read(out, 'issues.jsonl')).toBe('');
    expect(manifest.data.issues).toEqual({ rows: 0, gaps: [] });
  });

  test('長い日本語の行が何千あっても、全部の行がそのまま読める', async () => {
    const out = await temp();
    const labels = Array.from({ length: 3000 }, (_, i) => ({
      name: `${i}`,
      description: 'あい'.repeat(i % 900),
    }));
    const { data } = await open({ pulls: pulls(1), more: { labels } });
    await exportData(data, out, { skip: HEAVY });
    expect(await rows(out, 'labels.jsonl')).toEqual(labels);
  });

  test('頼めば、ジョブも書く', async () => {
    const out = await temp();
    const { data } = await open({ pulls: pulls(1) });
    await exportData(data, out);
    const allRows = await rows(out, 'jobs.jsonl');
    expect(allRows[0]).toMatchObject({
      run: 1,
      attempt: 1,
      name: '用意',
      start: ago(2),
    });
  });

  test('読めなかったものは、前のファイルも消して、訳を残す。ほかは書く', async () => {
    const out = await temp();
    const opened = await open({ pulls: pulls(1) });
    await exportData(opened.data, out, { skip: HEAVY });
    const denied = await open({ pulls: pulls(1) }, {}, (api) => async (path) => {
      if (path.includes('/labels')) throw new ApiError(403, path);
      return api(path);
    });
    await exportData(denied.data, out, { skip: HEAVY });
    const files = await readdir(join(out, 'acme--web'));
    expect(files).not.toContain('labels.jsonl');
    expect(files).toContain('releases.jsonl');
    const manifest = JSON.parse(await read(out, 'manifest.json')) as Manifest;
    expect(manifest.complete).toBe(false);
    expect(manifest.data.labels).toMatchObject({ rows: null, gaps: [{ kind: 'failed' }] });
  });

  test('上限に当たったら、そこから先は読んでいないと書く', async () => {
    const out = await temp();
    const { data } = await open({ pulls: pulls(1) }, {}, only(6));
    const { manifest, limited } = await exportData(data, out, { skip: HEAVY });
    expect(limited).toBeInstanceOf(RateLimitError);
    expect(manifest.data.pulls?.rows).toBe(1);
    expect(manifest.data.releases).toMatchObject({ rows: null, gaps: [{ kind: 'failed' }] });
  });
});

describe('レポート', () => {
  const report = async (wrap: (api: Api) => Api, config = {}) => {
    const { api } = fakeGitHub({ 'acme/web': { pulls: pulls(12) } });
    return build(
      { repos: ['acme/web'], ...config },
      { api: wrap(api), now: NOW, cache: await temp() },
    );
  };

  test('欠けた訳を、読むときの注意に出す。設定で絞ったものは出さない', async () => {
    const denied = await report((api) => async (path) => {
      if (path.includes('/actions/')) throw new ApiError(403, path);
      return api(path);
    });
    expect(denied.pages[0]?.notes.join(',')).toContain('CI の実行: 読めなかった（HTTP 403）');
    const narrowed = await report((api) => api, { since: '2026-06-09' });
    expect(narrowed.pages[0]?.notes).toEqual([]);
  });

  test('回数の上限に当たったら、欠けだらけのレポートを作らずに止まり、戻る時刻を伝える', async () => {
    await Promise.all(
      [0, 10, 45].map((count) =>
        expect(report(only(count))).rejects.toThrow('2026-06-10T00:00:00+00:00 に戻る'),
      ),
    );
  });
});
