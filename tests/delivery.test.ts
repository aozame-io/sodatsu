import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { build, delivery, type Page, type RepoOptions } from '../src/index.ts';
import { ago, fakeGitHub, type FakePull, type FakeRepo, NOW } from './fakeGitHub.ts';

const made: string[] = [];
afterAll(() => Promise.all(made.map((dir) => rm(dir, { recursive: true }))));
async function read(repo: FakeRepo, options: Partial<RepoOptions> = {}): Promise<Page> {
  const cache = await mkdtemp(join(tmpdir(), 'sodatsu-delivery-'));
  made.push(cache);
  const { api } = fakeGitHub({ 'acme/web': repo });
  const report = await build(
    { repos: [{ repo: 'acme/web', ...options }], plugins: [delivery], bucket: 'hour' },
    { api, now: NOW, cache },
  );
  expect(report.failures).toEqual([]);
  return report.pages[0] as Page;
}
const stat = (page: Page, label: string) => {
  const found = page.sections[0]?.panels.find((p) => p.type === 'stat' && p.label === label);
  return found?.type === 'stat' ? found.value : undefined;
};
const pull = (merged: number, over: Partial<FakePull> = {}): FakePull => ({
  title: '✨ 足す',
  opened: merged + 1,
  merged,
  ...over,
});
const issue = (number: number, opened: number, closed: number | null, label = 'incident') => ({
  number,
  created_at: ago(opened),
  closed_at: closed === null ? null : ago(closed),
  state: closed === null ? 'open' : 'closed',
  user: { login: 'someone' },
  labels: [{ name: label }],
});

describe('何をデプロイとみなすか', () => {
  const deployment = (id: number, environment: string, hours: number, state: string) => ({
    [`deployments/${id}/statuses`]: [{ id, state, created_at: ago(hours) }],
    row: { id, environment, created_at: ago(hours + 0.1), creator: { login: 'someone' } },
  });

  test('環境を決めると、そこに出せた回だけを数え、落ちた回は別に出す', async () => {
    const all = [
      deployment(1, 'production', 9, 'success'),
      deployment(2, 'production', 5, 'failure'),
      deployment(3, 'production', 4, 'success'),
      deployment(4, 'preview', 3, 'success'),
      deployment(5, 'production', 2, 'in_progress'),
    ];
    const states = all.flatMap((one) => Object.entries(one).filter(([key]) => key !== 'row'));
    const more: Record<string, object[]> = {
      ...(Object.fromEntries(states) as Record<string, object[]>),
      deployments: all.map(({ row }) => row),
    };
    const page = await read(
      { pulls: [pull(6)], releases: [1], more },
      { deploys: { environment: 'production' } },
    );
    expect(stat(page, 'デプロイの頻度')).toBe(2);
    expect(stat(page, '出せなかったデプロイ')).toBe(33.3);
    // 8 時間前のコミットが、4 時間前に出た
    expect(stat(page, '変更のリードタイム')).toBe(4);
  });

  test('省くとリリースで数え、出せなかった回は出さない', async () => {
    const page = await read({ pulls: [pull(6)], releases: [5, 1] });
    expect(stat(page, 'デプロイの頻度')).toBe(2);
    expect(stat(page, '出せなかったデプロイ')).toBeUndefined();
  });
});

describe('障害', () => {
  test('ラベルがあれば、その前のデプロイの失敗とみなす。直したデプロイはやり直し', async () => {
    const page = await read(
      {
        // 2 本目が、障害の Issue を閉じる
        pulls: [pull(20), pull(14, { title: '🐛 直す', body: 'Fixes #100' }), pull(8), pull(4)],
        releases: [19, 13, 7, 3],
        // 同じデプロイの後に 2 つ立っても、失敗したデプロイは 1 つ
        more: { issues: [issue(100, 18, 12), issue(101, 17, 15), issue(102, 2, null, 'bug')] },
      },
      { incident: 'incident' },
    );
    expect(stat(page, '変更の失敗率')).toBe(25);
    expect(stat(page, 'やり直しのデプロイ')).toBe(25);
    expect(stat(page, '復旧までの時間')).toBe(240);
  });

  test('Issue を使わず、PR のラベルだけでも数えられる', async () => {
    const page = await read(
      { pulls: [pull(20), pull(14, { labels: ['incident'], opened: 16 })], releases: [19, 13] },
      { incident: 'incident' },
    );
    expect(stat(page, '変更の失敗率')).toBe(50);
    expect(stat(page, 'やり直しのデプロイ')).toBe(50);
    expect(stat(page, '復旧までの時間')).toBe(120);
  });

  test('決めていなければ CI で代わりにし、そう書く', async () => {
    const page = await read({
      pulls: [pull(20, { main: 'success' }), pull(14, { title: '🐛 直す', main: 'failure' })],
      releases: [19, 13],
    });
    expect(stat(page, '変更の失敗率')).toBe(50);
    expect(stat(page, 'やり直しのデプロイ')).toBe(50);
    expect(JSON.stringify(page)).toContain('CI が落ちた割合で代わりにしている');
    expect(JSON.stringify(page)).toContain('直しの PR だけのデプロイで代わりにしている');
  });

  test('デプロイが無い区切りでは、割合を 0 と書かない', async () => {
    const page = await read({ pulls: [pull(3)] }, { incident: 'incident' });
    expect(stat(page, '変更の失敗率')).toBeNull();
    expect(stat(page, 'やり直しのデプロイ')).toBeNull();
  });
});
