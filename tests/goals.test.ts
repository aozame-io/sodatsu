import { afterAll, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { build, goals, type RepoOptions } from '../src/index.ts';
import { ago, fakeGitHub, type FakePull, type FakeRepo, NOW } from './fakeGitHub.ts';

const made: string[] = [];
afterAll(() => Promise.all(made.map((dir) => rm(dir, { recursive: true }))));
async function pageOf(repo: FakeRepo, wanted?: RepoOptions['goals']) {
  const cache = await mkdtemp(join(tmpdir(), 'sodatsu-goals-'));
  made.push(cache);
  const { api } = fakeGitHub({ 'acme/web': repo });
  const report = await build(
    {
      repos: [{ repo: 'acme/web', ...(wanted === undefined ? {} : { goals: wanted }) }],
      plugins: [goals],
      bucket: 'hour',
    },
    { api, now: NOW, cache },
  );
  expect(report.failures).toEqual([]);
  return report.pages[0];
}
const read = async (repo: FakeRepo, wanted?: RepoOptions['goals']) => {
  const got = await pageOf(repo, wanted);
  return got?.sections[0]?.panels ?? [];
};
const review = (hours: number) => [
  {
    id: hours,
    user: { login: 'reviewer', type: 'User' },
    state: 'APPROVED',
    commit_id: 'a',
    submitted_at: ago(hours),
  },
];
const big = [{ filename: 'src/a.ts', additions: 500, deletions: 0 }];
const pulls: FakePull[] = [
  { title: '✨ 1', opened: 10, merged: 5 },
  { title: '✨ 2', opened: 10, merged: 2, files: big },
  { title: '✨ 3', opened: 10, merged: 9 },
  { title: '✨ 4', opened: 40, merged: 30 },
  { title: '✨ 5', opened: 12, files: big },
  { title: '✨ 6', opened: 1 },
  { title: '✨ 7', opened: 12, files: big, draft: true },
];
const repo: FakeRepo = {
  pulls,
  more: { 'pulls/1/reviews': review(9), 'pulls/2/reviews': review(4) },
};

test('目標を書いていなければ、何も出さない', async () => {
  expect(await read(repo)).toEqual([]);
});

test('書いた目標だけを、PR ごとに数える。レビューの無い PR は、待ちの目標に入れない', async () => {
  const [table] = await read(repo, { reviewHours: 2, cycleHours: 8, lines: 400, reviewed: true });
  expect(table).toMatchObject({
    rows: [
      ['最初のレビューを 2 時間以内に', 50, null, 50, 2],
      ['最初のコミットから 8 時間以内に入れる', 66.7, 0, 50, 3],
      ['PR 1 本を 400 行までに', 66.7, 100, 75, 3],
      ['ほかの人のレビューを通してから入れる', 66.7, 0, 50, 3],
    ],
  });
});

test('いま越えている PR は、番号で出す。下書きは除く', async () => {
  const [open, , late] = await read(repo, { reviewHours: 2, lines: 400, openPulls: 1 });
  expect(open).toMatchObject({
    value: 2,
    compare: { prev: 0 },
    hint: expect.stringContaining('1 本多い') as string,
  });
  expect(late).toMatchObject({
    rows: [
      ['#5', '最初のレビューを 2 時間以内に', '12 時間'],
      ['#5', 'PR 1 本を 400 行までに', '500 行'],
    ],
  });
});

test('いま越えているものを、変わった所にも出す。越えていなければ出さない', async () => {
  const texts = async (wanted: RepoOptions['goals']) => {
    const got = await pageOf(repo, wanted);
    return got?.findings.map(({ text }) => text);
  };
  expect(await texts({ lines: 400, openPulls: 1 })).toEqual([
    '目標を越えている、開いた PR が 1 本ある（#5）。',
    '開いている PR が 2 本で、目標の 1 本より多い。',
  ]);
  expect(await texts({ lines: 1000, openPulls: 2, reviewed: true })).toEqual([]);
});
