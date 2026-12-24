import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { collisions } from '../examples/lab/collisions.ts';
import { firstPassWhy } from '../examples/lab/first-pass.ts';
import { openPulls, stackOf } from '../examples/lab/open-pulls.ts';
import { gaps, pieces, stalls } from '../examples/lab/stalls.ts';
import type { Api } from '../src/github/client.ts';
import { build, type Page, type Panel, type Plugin, type Pull, type Run } from '../src/index.ts';
import { fakeGitHub, type FakeRepo, NOW } from './fakeGitHub.ts';

const made: string[] = [];
afterAll(() => Promise.all(made.map((dir) => rm(dir, { recursive: true }))));

/** extra は、にせの GitHub に無い道の答え */
async function page(repo: FakeRepo, plugin: Plugin, extra: Record<string, unknown> = {}): Promise<Page> {
  const cache = await mkdtemp(join(tmpdir(), 'sodatsu-lab-'));
  made.push(cache);
  const { api } = fakeGitHub({ 'acme/web': repo });
  const wrapped: Api = async (path) => {
    const at = path.replace('repos/acme/web/', '').replace(/\?.*$/, '');
    return at in extra ? extra[at] : api(path);
  };
  const report = await build(
    { repos: ['acme/web'], plugins: [plugin], audience: 'internal' },
    { api: wrapped, now: NOW, cache },
  );
  expect(report.failures).toEqual([]);
  return report.pages[0] as Page;
}
const panelsOf = (got: Page): readonly Panel[] => got.sections[0]?.panels ?? [];
function stat(got: Page, label: string): string | number | null | undefined {
  const found = panelsOf(got).find((p) => p.type === 'stat' && p.label === label);
  return found?.type === 'stat' ? found.value : undefined;
}
function rows(got: Page, title: string): readonly (readonly (string | number | null)[])[] {
  const found = panelsOf(got).find((p) => p.type === 'table' && p.title.startsWith(title));
  return found?.type === 'table' ? found.rows : [];
}

const M = 60_000;
const run = (start: number, end: number, conclusion: string): Run => ({
  id: 0, workflow: 'CI', attempt: 1, sha: '', branch: 'b', start: start * M, end: end * M, conclusion,
});
const pull = (over: Partial<Pull>): Pull =>
  ({ number: 1, state: 'open', branch: 'b', base: 'main', created: 0, closed: null, merged: null, ...over }) as Pull;

test('PR が 1 本も無ければ、何も出さない', async () => {
  for (const plugin of [firstPassWhy, collisions, stalls, openPulls])
    expect((await page({}, plugin)).sections).toEqual([]);
});

describe('一発で通らなかった訳', () => {
  test('やり直して通った PR を、一発から外す', async () => {
    const repo: FakeRepo = {
      pulls: [
        { title: '✨ 一発', opened: 9, merged: 8 },
        { title: '✨ やり直し', opened: 5, merged: 4, rerun: true },
      ],
    };
    const jobs = { jobs: [{ steps: [{ name: '用意', conclusion: 'success' }, { name: '試験', conclusion: 'failure' }] }] };
    const got = await page(repo, firstPassWhy, {
      'actions/runs/2/attempts/1': { conclusion: 'failure' },
      'actions/runs/2/attempts/1/jobs': jobs,
    });
    expect(stat(got, 'やり直しを数えた一発の割合')).toBe(50);
    expect(rows(got, 'どの手順')[0]?.slice(0, 2)).toEqual(['試験', 1]);
  });

  test('1 回目が取り消しなら、落ちたとは数えない', async () => {
    const repo: FakeRepo = { pulls: [{ title: '✨ 足す', opened: 5, merged: 4, rerun: true }] };
    const got = await page(repo, firstPassWhy, {
      'actions/runs/1/attempts/1': { conclusion: 'cancelled' },
      'actions/runs/1/attempts/1/jobs': { jobs: [] },
    });
    expect(got.sections).toEqual([]);
  });
});

test('同時に開いている PR は、開いた瞬間の数で分ける', async () => {
  const got = await page(
    { pulls: [{ title: 'a', opened: 9, merged: 5 }, { title: 'b', opened: 8, merged: 4 }, { title: 'c', opened: 2, merged: 1 }] },
    collisions,
  );
  expect(rows(got, '同時に開いていた数')[0]?.slice(0, 2)).toEqual(['0〜2 本', 3]);
  expect(rows(got, '同時に進む PR が')).toEqual([['src/a.ts', 1, 3]]);
});

describe('マージの停滞', () => {
  const states = (list: ReturnType<typeof pieces>) => list.map(({ state, from, to }) => [state, from / M, to / M]);

  test('開いている間を、すきまなく状態に分ける', () => {
    const pr = pull({ closed: 60 * M, merged: 60 * M });
    const runs = [run(5, 10, 'failure'), run(20, 30, 'success')];
    expect(states(pieces(pr, runs, [{ from: 40 * M, minutes: 10 }], 99 * M))).toEqual([
      ['CI が始まる前', 0, 5],
      ['CI を待っている', 5, 10],
      ['CI が落ちたまま', 10, 20],
      ['CI を待っている', 20, 30],
      ['通った後の待ち', 30, 40],
      ['既定ブランチが赤い', 40, 50],
      ['通った後の待ち', 50, 60],
    ]);
  });

  test('取り消した回は、落ちたことにしない', () => {
    const pr = pull({ closed: 30 * M });
    const runs = [run(0, 5, 'success'), run(10, 12, 'cancelled')];
    expect(states(pieces(pr, runs, [], 99 * M)).at(-1)).toEqual(['通った後の待ち', 12, 30]);
  });

  test('何も動いていない夜は、停滞に数えない', () => {
    const always = () => true;
    expect(gaps([0, 10], [0, 10], always, 1, 10)).toEqual([]);
    expect(gaps([0, 10], [0, 4, 5, 10], always, 1, 10)).toEqual([{ from: 0, to: 10, active: 2 }]);
    // 開いている PR が無ければ、入れるものが無かっただけ
    expect(gaps([0, 10], [0, 4, 5, 10], () => false, 1, 10)).toEqual([]);
  });
});

test('積み重なりは、孫まで数える。輪になっていても止まる', () => {
  const stack = [
    pull({ number: 1, branch: 'a' }),
    pull({ number: 2, branch: 'b', base: 'a' }),
    pull({ number: 3, branch: 'c', base: 'b' }),
    pull({ number: 4, branch: 'd' }),
    pull({ number: 5, branch: 'e', base: 'gone', state: 'merged' }),
  ];
  expect(stackOf(stack)).toEqual([
    { number: 1, below: 0, above: 2 },
    { number: 2, below: 1, above: 1 },
    { number: 3, below: 2, above: 0 },
  ]);
  const loop = [pull({ number: 1, branch: 'a', base: 'b' }), pull({ number: 2, branch: 'b', base: 'a' })];
  expect(stackOf(loop).map(({ below }) => below)).toEqual([1, 1]);
});
