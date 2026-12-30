import { describe, expect, test } from 'bun:test';

import {
  authors,
  build,
  collisions,
  issues,
  labels,
  narrowed,
  openPulls,
  output,
  type Pull,
  releaseContents,
  type Run,
  stalls,
  standard,
} from '../src/index.ts';
import { EXTRA, isStandard } from '../src/plugins/index.ts';
import { stackOf } from '../src/plugins/openPulls.ts';
import { gaps, pieces } from '../src/plugins/stalls.ts';
import { ago, fakeGitHub, NOW } from './fakeGitHub.ts';
import { page, rows, panelsOf, stat } from './page.ts';
import { temp } from './temp.ts';

const M = 60_000;
const run = (start: number, end: number, conclusion: string): Run => ({
  id: 0,
  workflow: 'CI',
  attempt: 1,
  sha: '',
  branch: 'b',
  headRepo: 'acme/web',
  start: start * M,
  end: end * M,
  timed: true,
  conclusion,
});
const pull = (over: Partial<Pull>): Pull =>
  ({
    number: 1,
    state: 'open',
    branch: 'b',
    base: 'main',
    created: 0,
    closed: null,
    merged: null,
    ...over,
  }) as Pull;

test('PR が 1 本も無ければ、何も出さない', async () => {
  const plugins = [
    collisions,
    stalls,
    openPulls,
    releaseContents,
    issues,
    labels({ 種類: { bug: '直し' } }),
    authors,
  ];
  const got = await Promise.all(plugins.map((plugin) => page({}, plugin, { releases: [] })));
  expect(got.map(({ sections }) => sections)).toEqual(plugins.map(() => []));
});

test('同時に開いている PR は、開いた瞬間の数で分ける', async () => {
  const got = await page(
    {
      pulls: [
        { title: 'a', opened: 9, merged: 5 },
        { title: 'b', opened: 8, merged: 4 },
        { title: 'c', opened: 2, merged: 1 },
      ],
    },
    collisions,
  );
  expect(rows(got, '同時に開いていた数')[0]?.slice(0, 2)).toEqual(['0〜2 本', 3]);
  expect(rows(got, '同時に進む PR が')).toEqual([['src/a.ts', 1, 3]]);
});

describe('マージの停滞', () => {
  const states = (list: ReturnType<typeof pieces>) =>
    list.map(({ state, from, to }) => [state, from / M, to / M]);

  test('開いている間を、すきまなく状態に分ける', () => {
    const pr = pull({ closed: 60 * M, merged: 60 * M });
    const runs = [run(5, 10, 'failure'), run(20, 30, 'success')];
    expect(states(pieces(pr, runs, [{ from: 40 * M, minutes: 10 }], 99 * M))).toEqual([
      ['CI が始まる前', 0, 5],
      ['CI を待っている', 5, 10],
      ['CI が落ちたまま', 10, 20],
      ['CI を待っている', 20, 30],
      ['CI が通った後の待ち', 30, 40],
      ['既定ブランチの CI が落ちたまま', 40, 50],
      ['CI が通った後の待ち', 50, 60],
    ]);
  });

  test('取り消した回は、落ちたことにしない', () => {
    const pr = pull({ closed: 30 * M });
    const runs = [run(0, 5, 'success'), run(10, 12, 'cancelled')];
    expect(states(pieces(pr, runs, [], 99 * M)).at(-1)).toEqual(['CI が通った後の待ち', 12, 30]);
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
  const loop = [
    pull({ number: 1, branch: 'a', base: 'b' }),
    pull({ number: 2, branch: 'b', base: 'a' }),
  ];
  expect(stackOf(loop).map(({ below }) => below)).toEqual([1, 1]);
});

describe('ラベルと、出した人', () => {
  const pulls = [
    { title: 'a', opened: 9, merged: 5, labels: ['bug'], author: 'kou' },
    {
      title: 'b',
      opened: 8,
      merged: 4,
      author: 'otsu',
      message: '直す\n\nCo-authored-by: Claude Opus 5.6 <noreply@anthropic.com>',
    },
  ];

  test('使っていない分類は出さず、付いていない PR の数を並べる', async () => {
    const got = await page(
      { pulls },
      labels({ 種類: { bug: '直し', fix: '直し' }, 重さ: { big: '大' } }),
    );
    expect(panelsOf(got).length).toBe(1);
    expect(rows(got, '種類').map((row) => row.slice(0, 2))).toEqual([
      ['直し', 1],
      ['どれも付いていない', 1],
    ]);
  });

  test('標準の指標も、条件に合う PR だけで動く', async () => {
    const got = await page(
      { pulls },
      narrowed(output, '直し', (pr) => pr.labels.includes('bug')),
    );
    expect(got.sections[0]?.title).toBe('アウトプット（直し）');
    expect(stat(got, 'マージした PR')).toBe(1);
  });

  test('自分のレビューとボットのレビューは、待ちに数えない', async () => {
    const review = (login: string, hours: number, type = 'User') => ({
      user: { login, type },
      submitted_at: ago(hours),
    });
    const got = await page({ pulls }, authors, {
      'pulls/1/reviews': [review('kou', 8.9), review('bot', 8.8, 'Bot'), review('otsu', 7)],
    });
    expect(rows(got, '出した人')).toEqual([
      ['kou', 1, 0, 0, '2時間', '4時間'],
      ['otsu', 0, 1, 0, null, '4時間'],
    ]);
  });

  test('1 人だけのリポジトリでは出さない', async () => {
    const allGot = await page({ pulls: pulls.slice(0, 1) }, authors);
    expect(allGot.sections).toEqual([]);
  });
});

describe('付いてくるプラグインの選び方', () => {
  const names = (options?: Parameters<typeof standard>[0]) =>
    standard(options).map(({ name }) => name);

  test('省くと、誤解されやすいものと、人の名前が出るものは出さない', () => {
    expect(EXTRA).toEqual(['branches', 'collisions', 'labels', 'authors', 'ai-models']);
    expect(names().filter((name) => EXTRA.includes(name))).toEqual([]);
    expect(names()).toContain('stalls');
  });

  test('with で足し、without で外す。無い名前なら止まる', () => {
    expect(names({ with: ['ai-models'], without: ['stalls'] })).toEqual(
      names({ with: 'all' }).filter(
        (name) => !['branches', 'collisions', 'labels', 'authors', 'stalls'].includes(name),
      ),
    );
    expect(names({ labels: { 種類: { bug: '直し' } } })).toContain('labels');
    expect(() => standard({ with: ['ai-model'] })).toThrow('ai-model');
    expect(() => standard({ without: ['stall'] })).toThrow('stall');
  });

  test('公開のレポートには、人の名前が出るものを、publish に書いたときだけ出す', async () => {
    const pulls = [
      { title: 'a', opened: 9, merged: 5, author: 'kou', labels: ['bug'] },
      { title: 'b', opened: 8, merged: 4, author: 'otsu' },
    ];
    const read = async (publish: string[]) => {
      const cache = await temp();
      const { api } = fakeGitHub({ 'acme/web': { pulls } });
      const plugins = [...standard({ with: 'all' }), narrowed(stalls, '直し', () => true)];
      return build({ repos: ['acme/web'], plugins, publish }, { api, now: NOW, cache });
    };
    const closed = await read([]);
    expect(closed.failures).toEqual([]);
    expect(closed.dropped).toEqual(['authors']);
    expect(JSON.stringify(closed.pages)).not.toMatch(/kou|otsu/u);
    const allGot = await read(['authors']);
    expect(JSON.stringify(allGot.pages)).toContain('otsu');
  });

  test('書きかえたものは、付いてきたものとして扱わない', () => {
    expect(isStandard(stalls)).toBe(true);
    expect(isStandard({ ...stalls })).toBe(false);
    expect(isStandard(narrowed({ ...stalls }, 'x', () => true))).toBe(false);
  });
});

test('分け方を決めなければ、多いラベルから並べる', async () => {
  const pulls = [['b'], ['a', 'b'], []].map((own) => ({
    title: 'x',
    opened: 5,
    merged: 4,
    labels: own,
  }));
  const got = await page({ pulls }, labels());
  expect(rows(got, 'ラベル').map((row) => row.slice(0, 2))).toEqual([
    ['b', 2],
    ['a', 1],
    ['どれも付いていない', 1],
  ]);
});
