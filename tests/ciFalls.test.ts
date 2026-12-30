import { describe, expect, test } from 'bun:test';

import { build, ciFalls, type Page } from '../src/index.ts';
import { LIMIT, stepOf } from '../src/plugins/ciFalls.ts';
import { fakeGitHub, type FakePull, type FakeRepo, type FakeTry, NOW } from './fakeGitHub.ts';
import { temp } from './temp.ts';

async function read(repo: FakeRepo, cache?: string, ci?: string) {
  const { api, calls } = fakeGitHub({ 'acme/web': repo });
  // にせの GitHub は、ワークフローを決めた一覧も同じ答えにする
  const all: typeof api = (path) =>
    api(path.replace('actions/workflows/ci.yml/runs', 'actions/runs'));
  const report = await build(
    { repos: [{ repo: 'acme/web', ...(ci === undefined ? {} : { ci }) }], plugins: [ciFalls] },
    { api: all, now: NOW, cache: cache ?? (await temp()) },
  );
  expect(report.failures).toEqual([]);
  return { page: report.pages[0] as Page, calls };
}
const panels = (page: Page) => page.sections[0]?.panels ?? [];
const stat = (page: Page, label: string) => {
  const found = panels(page).find((p) => p.type === 'stat' && p.label === label);
  return found?.type === 'stat' ? found.value : undefined;
};
const table = (page: Page, title: string) => {
  const found = panels(page).find((p) => p.type === 'table' && p.title.startsWith(title));
  return found?.type === 'table' ? found.rows : [];
};
const pull = (
  commits: (string[] | null)[],
  tries: FakeTry[],
  over: Partial<FakePull> = {},
): FakePull => ({
  title: '✨ 足す',
  opened: 9,
  merged: 4,
  commits,
  tries,
  ...over,
});
const fell: FakeTry = { commit: 0, conclusion: 'failure', step: 'テスト' };
const passed: FakeTry = { commit: 1, conclusion: 'success' };

describe('何をして通ったか', () => {
  const how = async (commits: (string[] | null)[], tries: FakeTry[]) => {
    const { page } = await read({ pulls: [pull(commits, tries)] }, undefined, 'ci.yml');
    return table(page, '何をして通ったか').map(([what, count]) => [what, count]);
  };

  test('足したコミットの中身で分ける', async () => {
    const src = ['src/a.ts'];
    expect(await how([src, ['src/b.ts', 'tests/b.test.ts']], [fell, passed])).toEqual([
      ['製品コードを直した', 1],
    ]);
    expect(await how([src, ['tests/b.test.ts']], [fell, passed])).toEqual([
      ['テストを直した（製品コードはそのまま）', 1],
    ]);
    expect(await how([src, ['README.md']], [fell, passed])).toEqual([
      ['ほかを直した（設定やドキュメント）', 1],
    ]);
    expect(await how([src, null], [fell, passed])).toEqual([
      ['既定ブランチなどを取りこんだだけ', 1],
    ]);
    expect(await how([src], [fell, { ...passed, commit: 0 }])).toEqual([
      ['やり直しただけ（コードは同じ）', 1],
    ]);
    expect(await how([src], [fell])).toEqual([['その PR では、まだ通っていない', 1]]);
  });

  test('後から push した回が先に通り終わっても、かかった時間は負にならない', async () => {
    const { page } = await read(
      { pulls: [pull([['src/a.ts'], ['src/b.ts']], [{ ...fell, minutes: 90 }, passed])] },
      undefined,
      'ci.yml',
    );
    expect(table(page, '何をして通ったか')[0]?.at(-1)).toBe(0);
  });

  test('続けて落ちたら、それぞれ、次に通るまでに足したもので決める', async () => {
    const got = await how(
      [['src/a.ts'], ['src/b.ts'], ['tests/b.test.ts']],
      [fell, { ...fell, commit: 1 }, { ...passed, commit: 2 }],
    );
    expect(got).toEqual([
      ['テストを直した（製品コードはそのまま）', 1],
      ['製品コードを直した', 1],
    ]);
  });

  test('ほかのワークフローが通っても、通ったことにしない', async () => {
    expect(
      await how([['src/a.ts'], ['src/b.ts']], [fell, { ...passed, workflow: '見た目' }]),
    ).toEqual([['その PR では、まだ通っていない', 1]]);
  });
});

describe('force-push で消えたコミット', () => {
  // 9 個目のコミットは、PR に残っていない
  const gone: FakeTry = { ...fell, commit: 9 };

  test('落ちた回には数え、何を直したかは分からないと書く', async () => {
    const { page } = await read({ pulls: [pull([['src/a.ts'], ['src/b.ts']], [gone, passed])] });
    expect(stat(page, 'PR の CI が落ちた回')).toBe(1);
    expect(stat(page, 'コードを直さずに通った')).toBe(0);
    expect(table(page, '何をして通ったか').map(([what]) => what)).toEqual([
      'コミットを作り直した（force-push なので、直した所は分からない）',
    ]);
    expect(page.notes).toEqual([
      'PR の CI 2 回のうち 1 回（50%）は、コミットが PR に残っていない（force-push など）ので、走ったときに開いていた同じブランチの PR のものとした。',
    ]);
  });

  test('同じコミットのまま通ったなら、やり直しただけ', async () => {
    const { page } = await read({
      pulls: [pull([['src/a.ts']], [gone, { ...passed, commit: 9 }])],
    });
    expect(stat(page, 'コードを直さずに通った')).toBe(100);
  });

  test('どの PR のものか決まらなければ、割合を注意に書く', async () => {
    const { page } = await read({
      pulls: [pull([['src/a.ts']], [gone, { ...passed, commit: 0 }]), pull([['src/b.ts']], [])],
    });
    expect(page.notes).toEqual([
      'PR の CI 2 回のうち 1 回（50%）は、どの PR のものか分からないので、PR ごとの数字（一発で通った PR など）に入れていない。',
    ]);
  });
});

describe('やり直した回', () => {
  const rerun: FakeTry = { commit: 0, conclusion: 'success', first: 'failure', step: 'テスト' };

  test('一覧では通って見えても、1 回目が落ちていれば数え、一発から外す', async () => {
    const { page } = await read({
      pulls: [
        pull([['src/a.ts']], [{ commit: 0, conclusion: 'success' }]),
        pull([['src/a.ts']], [rerun]),
      ],
    });
    expect(stat(page, 'PR の CI が落ちた回')).toBe(1);
    expect(stat(page, 'コードを直さずに通った')).toBe(100);
    expect(stat(page, 'やり直しも数えた、一発で通った PR')).toBe(50);
    // ワークフローを決めていなければ、どのワークフローの手順かも書く
    expect(table(page, 'どの手順')[0]?.slice(0, 2)).toEqual(['CI / テスト', 1]);
  });

  test('1 回目が取り消しなら、落ちたとは数えない', async () => {
    const { page } = await read({
      pulls: [pull([['src/a.ts']], [{ ...rerun, first: 'cancelled' }])],
    });
    expect(page.sections).toEqual([]);
  });
});

test('落ちてから通るまでは、落ちた回の終わりから、通った回の終わりまで', async () => {
  const { page } = await read({ pulls: [pull([['src/a.ts'], ['src/b.ts']], [fell, passed])] });
  expect(stat(page, '落ちてから通るまで')).toBe(30);
});

test('2 度目は、控えから読む', async () => {
  const cache = await temp();
  const rerun: FakeTry = { commit: 0, conclusion: 'success', first: 'failure' };
  const repo: FakeRepo = {
    pulls: [pull([['src/a.ts'], ['src/b.ts']], [fell, passed]), pull([['src/a.ts']], [rerun])],
  };
  const [first, second] = [await read(repo, cache), await read(repo, cache)];
  const own = (calls: string[]) =>
    calls.filter((c) => /\/jobs|\/attempts\/|\/commits\/acme|\/commits\/web/u.test(c));
  expect(own(first.calls)).toHaveLength(4);
  expect(own(second.calls)).toEqual([]);
  expect(second.page).toEqual(first.page);
});

test('落ちた回が多ければ、新しい方から決めた数だけを読み、足りない数字は出さない', async () => {
  const many = Array.from({ length: LIMIT + 5 }, () => pull([['src/a.ts']], [fell]));
  const { page, calls } = await read({ pulls: many });
  expect(calls.filter((c) => c.includes('/jobs'))).toHaveLength(LIMIT);
  expect(stat(page, 'PR の CI が落ちた回')).toBe(LIMIT);
  expect(stat(page, 'やり直しも数えた、一発で通った PR')).toBeUndefined();
});

test('一度も落ちていなければ、何も出さない', async () => {
  const { page } = await read({
    pulls: [pull([['src/a.ts']], [{ commit: 0, conclusion: 'success' }])],
  });
  expect(page.sections).toEqual([]);
});

test('手順は、先に落ちたジョブのものにする。後の「全部通ったか」のジョブに引っぱられない', () => {
  const job = (
    name: string,
    end: number,
    failedStep: string | null,
    more: { start?: number; conclusion?: string } = {},
  ) => ({
    id: 0,
    name,
    queued: 0,
    start: 0,
    end,
    conclusion: 'failure',
    failedStep,
    runner: [],
    ...more,
  });
  const at = (...jobs: ReturnType<typeof job>[]) => stepOf({ conclusion: 'failure', end: 9, jobs });
  expect(at(job('まとめ', 9, '全部通ったか'), job('試験', 5, 'テスト'))).toBe('テスト');
  expect(at(job('用意', 3, null))).toBe('用意');
  expect(at()).toBe('手順が分からない');
  // 時間切れで打ち切られたジョブの後に、「全部通ったか」だけが落ちた
  const stopped = job('窓', 7, null, { conclusion: 'cancelled' });
  const gate = job('まとめ', 9, '全部通ったか', { start: 8 });
  expect(at(gate, stopped)).toBe('窓（打ち切り）');
  expect(at(stopped)).toBe('窓（打ち切り）');
  // 先に落ちたジョブがあって、残りが打ち切られた
  expect(at(gate, stopped, job('試験', 5, 'テスト'))).toBe('テスト');
});
