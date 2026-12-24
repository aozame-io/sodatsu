import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { fates, totals } from '../examples/lab/changes.ts';
import { collisions } from '../examples/lab/collisions.ts';
import { firstPassWhy } from '../examples/lab/first-pass.ts';
import { authors, byLabel, narrowed } from '../examples/lab/groups.ts';
import { closesOf, forecast, issues } from '../examples/lab/issues.ts';
import { openPulls, stackOf } from '../examples/lab/open-pulls.ts';
import { releaseContents } from '../examples/lab/releases.ts';
import { gaps, pieces, stalls } from '../examples/lab/stalls.ts';
import type { Api } from '../src/github/client.ts';
import { build, output, type Page, type Panel, type Plugin, type Pull, type Run } from '../src/index.ts';
import { defaultCategories } from '../src/rules.ts';
import { ago, fakeGitHub, type FakeRepo, NOW } from './fakeGitHub.ts';

const made: string[] = [];
afterAll(() => Promise.all(made.map((dir) => rm(dir, { recursive: true }))));

/** extra は、にせの GitHub に無い道の答え */
async function page(repo: FakeRepo, plugin: Plugin, extra: Record<string, unknown> = {}): Promise<Page> {
  const cache = await mkdtemp(join(tmpdir(), 'sodatsu-lab-'));
  made.push(cache);
  const { api } = fakeGitHub({ 'acme/web': repo });
  const wrapped: Api = async (path) => {
    const at = path.replace('repos/acme/web/', '').replace(/\?.*$/, '');
    // にせの GitHub が知らない一覧は、空で答える
    if (/^(?:tags|milestones|issues\/events|pulls\/\d+\/reviews)$/.test(at) && !(at in extra)) return [];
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
  for (const plugin of [firstPassWhy, collisions, stalls, openPulls, releaseContents, issues, byLabel({ 種類: { bug: '直し' } }), authors])
    expect((await page({}, plugin, { releases: [] })).sections).toEqual([]);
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

describe('すぐ書き直された行', () => {
  const count = async (log: string, window = 10, now = 100) => {
    async function* lines() {
      yield* log.trim().split('\n');
    }
    return fates(lines(), defaultCategories, window * 1000, now * 1000);
  };
  const file = (at: number, hunks: string, name = 'src/a.ts') =>
    `commit ${at}\n\ndiff --git a/${name} b/${name}\n--- a/${name}\n+++ b/${name}\n${hunks}\n`;

  test('窓の中で消えた行だけを数え、前の行がずれても取り違えない', async () => {
    const log = [
      file(1, '@@ -0,0 +1,3 @@\n+一\n+二\n+三'),
      // 先頭に足して、元の「二」がずれる
      file(20, '@@ -0,0 +1,2 @@\n+新\n+新'),
      // 「新」を 1 行（窓の中）と、「二」を 1 行（窓の外）消す
      file(25, '@@ -1 +0,0 @@\n-新\n@@ -4 +2,0 @@\n-二'),
    ].join('');
    expect(await count(log)).toEqual([{ category: '製品コード', added: 5, rewritten: 1 }]);
  });

  test('窓がまだ終わっていない行は、分母にも入れない', async () => {
    const log = file(1, '@@ -0,0 +1 @@\n+古') + file(95, '@@ -1 +1 @@\n-古\n+新');
    expect(await count(log)).toEqual([{ category: '製品コード', added: 1, rewritten: 0 }]);
  });

  test('名前が変わったファイルの行は、入り直したことにしない。中身が記号で始まっても読み違えない', async () => {
    const log =
      file(1, '@@ -0,0 +1,2 @@\n+-- a/x\n+++ b/y') +
      'commit 5\n\ndiff --git a/src/a.ts b/src/b.ts\nsimilarity index 100%\nrename from src/a.ts\nrename to src/b.ts\n' +
      file(8, '@@ -1,2 +0,0 @@\n--- a/x\n-++ b/y', 'src/b.ts');
    expect(await count(log)).toEqual([{ category: '製品コード', added: 2, rewritten: 2 }]);
  });
});

test('区切りごとの合計は、空いた所を 0 で埋め、週は月曜から', () => {
  const at = (day: string) => Date.parse(`${day}T00:00:00Z`);
  const period = { bucket: 'week', tz: 0 } as Parameters<typeof totals>[1];
  expect(totals([[at('2026-06-07'), 5], [at('2026-06-08'), 1], [at('2026-06-22'), 2]], period)).toEqual([
    { label: '06/01', value: 5 },
    { label: '06/08', value: 1 },
    { label: '06/15', value: 0 },
    { label: '06/22', value: 2 },
  ]);
});

describe('リリース', () => {
  const pulls = [{ title: '✨ a', opened: 50, merged: 40 }, { title: '🐛 b', opened: 29, merged: 28 }];
  const release = (hours: number, over: object = {}) => ({
    tag_name: `v${hours}`, published_at: ago(hours), draft: false, prerelease: false, body: '', assets: [], ...over,
  });

  test('Releases で数え、下書きは数えない。直後の直しは、窓が終わったものだけ', async () => {
    const got = await page({ pulls }, releaseContents, {
      releases: [release(1), release(30, { assets: [{ download_count: 3 }, { download_count: 4 }] }), release(5, { published_at: null, draft: true })],
    });
    expect(stat(got, 'リリース')).toBe(2);
    const table = rows(got, 'リリースごと').map(([tag, , prs, , , , early, , downloads]) => [tag, prs, early, downloads]);
    expect(table).toEqual([['v1', 1, null, null], ['v30', 1, 1, 7]]);
  });

  test('Releases が無ければタグで数え、そう書く', async () => {
    const got = await page({ pulls }, releaseContents, {
      releases: [],
      tags: [{ name: 'v1.0.0-rc.1', commit: { sha: 'x' } }],
      'commits/x': { commit: { committer: { date: ago(20) } } },
    });
    expect(panelsOf(got)[0]).toMatchObject({ value: 1, hint: expect.stringContaining('タグ') });
    expect(rows(got, 'リリースごと')[0]?.[0]).toBe('v1.0.0-rc.1（プレ）');
  });
});

describe('Issue とマイルストーン', () => {
  test('閉じる番号を全部読み、例やテンプレートの中は読まない', () => {
    expect(closesOf('Closes #1, fixes #2\nresolved: #3\ndiscloses #9\n`fix #4` <!-- closes #5 -->\n```\nfix #6\n```')).toEqual([1, 2, 3]);
  });

  test('入れた後に開き直されたものだけを数える', async () => {
    const issue = (number: number) => ({ number, created_at: ago(72), closed_at: ago(24) });
    const got = await page(
      { pulls: [{ title: '🐛 a', opened: 30, merged: 24, body: 'fixes #11, fixes #12' }, { title: '✨ b', opened: 9, merged: 8 }] },
      issues,
      {
        issues: [issue(11), issue(12)],
        'issues/events': [
          { event: 'reopened', created_at: ago(20), issue: { number: 11 } },
          { event: 'reopened', created_at: ago(50), issue: { number: 12 } },
        ],
      },
    );
    expect(stat(got, 'Issue が立ってから、直す PR が入るまで')).toBe(2);
    expect(stat(got, 'Issue につながった PR')).toBe(50);
    expect(stat(got, '入れた後に開き直された Issue')).toBe(50);
  });

  test('見込みは幅で出し、記録が足りなければ出さない', () => {
    const week = 7 * 24 * 3_600_000;
    const base = { title: '', due: null, late: 0, total: 20, done: 10, since: 0 };
    const now = 10 * week;
    // 直近 6 週に 1、1、1、2、2、2 本ずつ
    const closedAt = [1, 1, 1, 2, 2, 2].flatMap((count, i) => Array.from({ length: count }, () => now - (i + 0.5) * week));
    expect(forecast({ ...base, closedAt }, now)).toEqual({ early: now + 5 * week, late: now + 10 * week });
    // 止まっている週が多ければ、遅い側は見通せない
    expect(forecast({ ...base, closedAt: [1, 1, 1, 2, 2, 2].map((i) => now - i * 0.9 * week) }, now)?.late).toBeNull();
    expect(forecast({ ...base, closedAt: closedAt.slice(0, 4) }, now)).toBeNull();
    expect(forecast({ ...base, closedAt, since: now - 2 * week }, now)).toBeNull();
    expect(forecast({ ...base, closedAt, done: 20 }, now)).toBeNull();
  });
});

describe('ラベルと、出した人', () => {
  const pulls = [
    { title: 'a', opened: 9, merged: 5, labels: ['bug'], author: 'kou' },
    { title: 'b', opened: 8, merged: 4, author: 'otsu', message: '直す\n\nCo-authored-by: Claude Opus 5.6 <noreply@anthropic.com>' },
  ];

  test('使っていない分類は出さず、付いていない PR の数を並べる', async () => {
    const got = await page({ pulls }, byLabel({ 種類: { bug: '直し', fix: '直し' }, 重さ: { big: '大' } }));
    expect(panelsOf(got).length).toBe(1);
    expect(rows(got, '種類').map((row) => row.slice(0, 2))).toEqual([['直し', 1], ['どれも付いていない', 1]]);
  });

  test('標準の指標も、条件に合う PR だけで動く', async () => {
    const got = await page({ pulls }, narrowed(output, '直し', (pr) => pr.labels.includes('bug')));
    expect(got.sections[0]?.title).toBe('アウトプット（直し）');
    expect(stat(got, 'マージした PR')).toBe(1);
  });

  test('自分のレビューとボットのレビューは、待ちに数えない', async () => {
    const review = (login: string, hours: number, type = 'User') => ({ user: { login, type }, submitted_at: ago(hours) });
    const got = await page({ pulls }, authors, {
      'pulls/1/reviews': [review('kou', 8.9), review('bot', 8.8, 'Bot'), review('otsu', 7)],
    });
    expect(stat(got, 'ほかの人がレビューしていない PR')).toBe(50);
    expect(rows(got, '出した人')).toEqual([['kou', 1, 0, 0, 2, 4], ['otsu', 0, 1, 0, null, 4]]);
  });

  test('1 人だけのリポジトリでは出さない', async () => {
    expect((await page({ pulls: pulls.slice(0, 1) }, authors)).sections).toEqual([]);
  });
});
