import { afterAll, describe, expect, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { Api } from '../src/github/client.ts';
import {
  authors,
  build,
  codeChanges,
  collisions,
  issues,
  labels,
  narrowed,
  openPulls,
  output,
  type Page,
  type Panel,
  type Plugin,
  type Pull,
  releaseContents,
  type Run,
  stalls,
  standard,
} from '../src/index.ts';
import { totals, walk } from '../src/plugins/codeChanges.ts';
import { EXTRA, isStandard } from '../src/plugins/index.ts';
import { closesOf, forecast } from '../src/plugins/issues.ts';
import { stackOf } from '../src/plugins/openPulls.ts';
import { isPre } from '../src/plugins/releaseContents.ts';
import { gaps, pieces } from '../src/plugins/stalls.ts';
import { defaultCategories } from '../src/rules.ts';
import { ago, fakeGitHub, type FakeRepo, NOW } from './fakeGitHub.ts';

const made: string[] = [];
afterAll(() => Promise.all(made.map((dir) => rm(dir, { recursive: true }))));

/** extra は、にせの GitHub に無い道の答え */
async function page(
  repo: FakeRepo,
  plugin: Plugin,
  extra: Record<string, unknown> = {},
  config: { maxPulls?: number } = {},
): Promise<Page> {
  const cache = await mkdtemp(join(tmpdir(), 'sodatsu-extras-'));
  made.push(cache);
  const { api } = fakeGitHub({ 'acme/web': repo });
  const wrapped: Api = async (path) => {
    const at = path.replace('repos/acme/web/', '').replace(/\?.*$/u, '');
    // にせの GitHub が知らない一覧は、空で答える
    if (/^(?:tags|milestones|issues\/events|pulls\/\d+\/reviews)$/u.test(at) && !(at in extra))
      return [];
    return at in extra ? extra[at] : api(path);
  };
  const report = await build(
    { repos: ['acme/web'], plugins: [plugin], audience: 'internal', ...config },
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
  const loop = [
    pull({ number: 1, branch: 'a', base: 'b' }),
    pull({ number: 2, branch: 'b', base: 'a' }),
  ];
  expect(stackOf(loop).map(({ below }) => below)).toEqual([1, 1]);
});

describe('すぐ書き直された行', () => {
  const read = async (log: string, window = 10, now = 100) => {
    async function* lines() {
      yield* log.trim().split('\n');
    }
    return walk(lines(), defaultCategories, window * 1000, now * 1000);
  };
  const count = async (log: string) => {
    const allGot = await read(log);
    return allGot.fates;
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
    const log = `${file(
      1,
      '@@ -0,0 +1,2 @@\n+-- a/x\n+++ b/y',
    )}commit 5\n\ndiff --git a/src/a.ts b/src/b.ts\nsimilarity index 100%\nrename from src/a.ts\nrename to src/b.ts\n${file(
      8,
      '@@ -1,2 +0,0 @@\n--- a/x\n-++ b/y',
      'src/b.ts',
    )}`;
    expect(await count(log)).toEqual([{ category: '製品コード', added: 2, rewritten: 2 }]);
  });

  test('変えた行を、増えた行、入ってすぐの行、前からある行に分ける。数えない種類は入れない', async () => {
    const log = [
      file(1, '@@ -0,0 +1,3 @@\n+一\n+二\n+三'),
      file(20, '@@ -1 +1,3 @@\n-一\n+新\n+新\n+新'),
      // 入ってすぐの「新」1 行と、前からある「二」と「三」を消し、2 行にする
      file(25, '@@ -3,3 +3,2 @@\n-新\n-二\n-三\n+直\n+直'),
      file(26, '@@ -0,0 +1 @@\n+x', 'bun.lock'),
    ].join('');
    const allGot = await read(log);
    expect(allGot.works).toEqual([
      { at: 1000, fresh: 3, young: 0, old: 0 },
      { at: 20_000, fresh: 2, young: 0, old: 1 },
      { at: 25_000, fresh: 0, young: 1, old: 2 },
      { at: 26_000, fresh: 0, young: 0, old: 0 },
    ]);
  });
});

test('区切りごとの合計は、空いた所を 0 で埋め、週は月曜から', () => {
  const at = (day: string) => Date.parse(`${day}T00:00:00Z`);
  const period = { bucket: 'week', tz: 0 } as Parameters<typeof totals>[1];
  expect(
    totals(
      [
        [at('2026-06-07'), 5],
        [at('2026-06-08'), 1],
        [at('2026-06-22'), 2],
      ],
      period,
    ),
  ).toEqual([
    { label: '06/01', value: 5 },
    { label: '06/08', value: 1 },
    { label: '06/15', value: 0 },
    { label: '06/22', value: 2 },
  ]);
});

describe('リリース', () => {
  const pulls = [
    { title: '✨ a', opened: 50, merged: 40 },
    { title: '🐛 b', opened: 29, merged: 28 },
  ];
  const release = (hours: number, over: object = {}) => ({
    tag_name: `v${hours}`,
    published_at: ago(hours),
    draft: false,
    prerelease: false,
    body: '',
    assets: [],
    ...over,
  });

  test('Releases で数え、下書きは数えない。直後の直しは、窓が終わったものだけ', async () => {
    const got = await page({ pulls }, releaseContents, {
      releases: [
        release(1),
        release(30, { assets: [{ download_count: 3 }, { download_count: 4 }] }),
        release(5, { published_at: null, draft: true }),
      ],
    });
    expect(stat(got, 'リリース')).toBe(2);
    const table = rows(got, 'リリースごと').map((row) => [row[0], row[2], row[6], row[8]]);
    expect(table).toEqual([
      ['v1', 1, null, null],
      ['v30', 1, 1, 7],
    ]);
  });

  test('Releases が無ければタグで数え、そう書く', async () => {
    const got = await page({ pulls }, releaseContents, {
      releases: [],
      tags: [{ name: 'v1.0.0-rc.1', commit: { sha: 'x' } }],
      'commits/x': { commit: { committer: { date: ago(20) } } },
    });
    expect(panelsOf(got)[0]).toMatchObject({
      value: 1,
      hint: expect.stringContaining('タグ') as string,
    });
    expect(rows(got, 'リリースごと')[0]?.[0]).toBe('v1.0.0-rc.1（プレ）');
  });

  test('タグが多くても黙って切らず、時刻を読まなかった数を書く', async () => {
    const tags = Array.from({ length: 60 }, (_, i) => ({
      name: `v${i}`,
      commit: { sha: `t${i}` },
    }));
    const dates = tags.map(({ commit }) => [
      `commits/${commit.sha}`,
      { commit: { committer: { date: ago(20) } } },
    ]);
    const got = await page({ pulls }, releaseContents, {
      releases: [],
      tags,
      ...(Object.fromEntries(dates) as Record<string, object>),
    });
    expect(panelsOf(got)[0]).toMatchObject({
      value: 50,
      hint: expect.stringContaining('時刻を読んでいないもの 10 個は入れずに') as string,
    });
  });

  test('PR を途中までしか読んでいなければ、古いリリースを 0 本と書かない', async () => {
    const many = [80, 60, 20, 10].map((opened) => ({ title: 'a', opened, merged: opened - 1 }));
    const got = await page(
      { pulls: many },
      releaseContents,
      { releases: [release(70), release(15), release(5)] },
      { maxPulls: 2 },
    );
    expect(rows(got, 'リリースごと').map(([tag, , prs]) => [tag, prs])).toEqual([
      ['v5', 1],
      ['v15', null],
      ['v70', null],
    ]);
    expect(stat(got, 'リリース 1 回の PR')).toBe(1);
  });

  test('プレリリースの形の名前', () => {
    const pre = ['v1.0.0-rc.1', '1.0.0b1', '1.0.0rc2', '2.0.dev0', 'pkg@1.0.0-next.3', '1.0-beta'];
    const full = ['v1.0.0', '1.0', 'pkg-a@1.0.0', 'release-2024', 'v2', '1.0.0.post1'];
    expect([...pre, ...full].filter(isPre)).toEqual(pre);
  });
});

describe('Issue とマイルストーン', () => {
  test('閉じる番号を全部読み、例やテンプレートの中は読まない', () => {
    expect(
      closesOf(
        'Closes #1, fixes #2\nresolved: #3\ndiscloses #9\n`fix #4` <!-- closes #5 -->\n```\nfix #6\n```',
        'acme/web',
      ),
    ).toEqual([1, 2, 3]);
  });

  test('URL と owner/name# の形も読み、ほかのリポジトリの Issue は読まない', () => {
    const body =
      'Fixes https://github.com/acme/web/issues/1, closes Acme/Web#2\nfixes acme/api#3, fixes https://github.com/acme/api/issues/4\nfixes https://github.com/acme/web/pull/5';
    expect(closesOf(body, 'acme/web')).toEqual([1, 2]);
  });

  test('入れた後に開き直されたものだけを数える', async () => {
    const issue = (number: number) => ({ number, created_at: ago(72), closed_at: ago(24) });
    const got = await page(
      {
        pulls: [
          { title: '🐛 a', opened: 30, merged: 24, body: 'fixes #11, fixes #12' },
          { title: '✨ b', opened: 9, merged: 8 },
        ],
      },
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

  test('開いているマイルストーンごとに、終わった数と、後から足された数を出す', async () => {
    const issue = (number: number, closed: number | null) => ({
      number,
      created_at: ago(500),
      closed_at: closed === null ? null : ago(closed),
      milestone: { number: 1 },
    });
    const milestone = (number: number, state: string) => ({
      number,
      title: `v${number}`,
      state,
      created_at: ago(400),
      due_on: ago(-48),
      open_issues: 1,
      closed_issues: number,
    });
    const added = (id: number, number: number, hours: number) => ({
      id,
      event: 'milestoned',
      created_at: ago(hours),
      issue: { number },
      milestone: { title: 'v1' },
    });
    const got = await page({}, issues, {
      issues: [issue(11, 24), issue(12, null)],
      milestones: [milestone(1, 'open'), milestone(2, 'closed')],
      // 11 は始めから、12 は 1 週間より後に入れた
      'issues/events': [added(1, 11, 399), added(2, 12, 100)],
    });
    expect(rows(got, '開いているマイルストーン').map((row) => row.slice(0, 5))).toEqual([
      ['v1', '1 / 2', 50, 2, 1],
    ]);
  });

  test('読んでいない PR があっても、マイルストーンの数は GitHub の数で出し、見込みは出さない', async () => {
    const got = await page({}, issues, {
      issues: [{ number: 11, created_at: ago(500), closed_at: ago(24), milestone: { number: 1 } }],
      milestones: [
        {
          number: 1,
          title: 'v1',
          state: 'open',
          created_at: ago(2000),
          due_on: null,
          open_issues: 7,
          closed_issues: 4,
        },
      ],
    });
    const row = rows(got, '開いているマイルストーン')[0];
    expect([row?.[1], row?.[5]]).toEqual(['4 / 11', '読んでいない PR があるので言えない']);
  });

  test('見込みは幅で出し、記録が足りなければ出さない', () => {
    const week = 7 * 24 * 3_600_000;
    const base = { title: '', due: null, late: 0, total: 20, done: 10, read: 20, since: 0 };
    const now = 10 * week;
    // 直近 6 週に 1、1、1、2、2、2 本ずつ
    const closedAt = [1, 1, 1, 2, 2, 2].flatMap((count, i) =>
      Array.from({ length: count }, () => now - (i + 0.5) * week),
    );
    expect(forecast({ ...base, closedAt }, now)).toEqual({
      early: now + 5 * week,
      late: now + 10 * week,
    });
    // 止まっている週が多ければ、遅い側は見通せない
    expect(
      forecast({ ...base, closedAt: [1, 1, 1, 2, 2, 2].map((i) => now - i * 0.9 * week) }, now)
        ?.late,
    ).toBeNull();
    expect(forecast({ ...base, closedAt: closedAt.slice(0, 4) }, now)).toBeNull();
    expect(forecast({ ...base, closedAt, since: now - 2 * week }, now)).toBeNull();
    expect(forecast({ ...base, closedAt, done: 20 }, now)).toBeNull();
  });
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
      ['kou', 1, 0, 0, 2, 4],
      ['otsu', 0, 1, 0, null, 4],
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
      const cache = await mkdtemp(join(tmpdir(), 'sodatsu-extras-'));
      made.push(cache);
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

test('履歴が途中までのクローンでは、書き直された行を数えず、そう書く', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'sodatsu-extras-'));
  made.push(dir);
  const git = (cwd: string, ...args: string[]) =>
    execFileSync(
      'git',
      [
        '-c',
        'commit.gpgsign=false',
        '-c',
        'user.name=t',
        '-c',
        'user.email=t@example.com',
        ...args,
      ],
      { cwd },
    );
  const origin = join(dir, 'origin');
  git(dir, 'init', '-q', origin);
  ['1', '2'].forEach((text) => {
    git(origin, 'commit', '-q', '--allow-empty', '-m', text);
  });
  git(dir, 'clone', '-q', '--depth', '1', `file://${origin}`, 'shallow');
  const read = async (clone: string) => {
    const { api } = fakeGitHub({ 'acme/web': { pulls: [{ title: 'a', opened: 9, merged: 5 }] } });
    const report = await build(
      { repos: [{ repo: 'acme/web', clone }], plugins: [codeChanges] },
      { api, now: NOW, cache: join(dir, 'cache') },
    );
    expect(report.failures).toEqual([]);
    return JSON.stringify(report.pages);
  };
  expect(await read(join(dir, 'shallow'))).toContain('fetch-depth: 0');
  expect(await read(origin)).not.toContain('fetch-depth: 0');
});
