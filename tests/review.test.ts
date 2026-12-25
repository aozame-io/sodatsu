import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { build, cycleTime, type Page, review } from '../src/index.ts';
import { ago, fakeGitHub, type FakePull, type FakeRepo, NOW } from './fakeGitHub.ts';

const made: string[] = [];
afterAll(() => Promise.all(made.map((dir) => rm(dir, { recursive: true }))));

async function read(repo: FakeRepo): Promise<Page> {
  const cache = await mkdtemp(join(tmpdir(), 'sodatsu-review-'));
  made.push(cache);
  const { api } = fakeGitHub({ 'acme/web': repo });
  const report = await build(
    { repos: ['acme/web'], plugins: [cycleTime, review], bucket: 'hour' },
    { api, now: NOW, cache },
  );
  expect(report.failures).toEqual([]);
  return report.pages[0] as Page;
}
const stat = (page: Page, label: string) => {
  const found = page.sections
    .flatMap(({ panels }) => [...panels])
    .find((p) => p.type === 'stat' && p.label === label);
  return found?.type === 'stat' ? found.value : undefined;
};

type By = { login?: string; type?: 'Bot' };
let id = 0;
const user = ({ login = 'reviewer', type }: By) => ({ login, type: type ?? 'User' });
const reviewed = (hours: number, state: string, by: By = {}, sha = 'a') => ({
  id: (id += 1),
  user: user(by),
  state,
  commit_id: sha,
  submitted_at: ago(hours),
});
const event = (hours: number, name: string, number = 1) => ({
  id: (id += 1),
  event: name,
  issue: { number },
  created_at: ago(hours),
});
const comment = (hours: number, by: By, number = 1) => ({
  id: (id += 1),
  user: user(by),
  created_at: ago(hours),
  issue_url: `https://api.github.com/repos/acme/web/issues/${number}`,
});
/** 最初のコミットは、開く 1 時間前 */
const pull: FakePull = { title: '✨ 足す', opened: 20, merged: 10 };
const one = (more: FakeRepo['more'], over: Partial<FakePull> = {}) =>
  read({ pulls: [{ ...pull, ...over }], more: more ?? {} });

describe('サイクルタイムの段階', () => {
  const stages = (page: Page) =>
    ['作業', '最初のレビュー待ち', 'レビュー', 'マージ待ち', 'レビューなしで入るまで'].map((name) =>
      stat(page, name),
    );

  test('段階を足すと、全体になる', async () => {
    const page = await one({
      'pulls/1/reviews': [reviewed(17, 'CHANGES_REQUESTED'), reviewed(12, 'APPROVED')],
    });
    expect(stat(page, 'サイクルタイム')).toBe(11);
    expect(stages(page)).toEqual([1, 3, 5, 2, undefined]);
  });

  test('レビューの無い PR は、待ちと混ぜない', async () => {
    const page = await one({});
    expect(stages(page)).toEqual([1, undefined, undefined, undefined, 10]);
  });

  test('下書きで開いた PR は、下書きをやめるまでが作業', async () => {
    const reviews = { 'pulls/1/reviews': [reviewed(14, 'APPROVED')] };
    expect(
      stages(await one({ ...reviews, 'issues/events': [event(16, 'ready_for_review')] })),
    ).toEqual([5, 2, 0, 4, undefined]);
    // 普通に開いて、後から下書きに戻したもの
    const back = [event(18, 'convert_to_draft'), event(16, 'ready_for_review')];
    expect(stages(await one({ ...reviews, 'issues/events': back }))).toEqual([
      1,
      6,
      0,
      4,
      undefined,
    ]);
    // 下書きのうちに付いたレビュー
    expect(
      stages(await one({ ...reviews, 'issues/events': [event(12, 'ready_for_review')] })),
    ).toEqual([7, 0, 0, 4, undefined]);
  });

  test('承認が無ければ最後のレビューまで。承認の後の質問では延ばさない', async () => {
    const asked = [reviewed(17, 'COMMENTED'), reviewed(15, 'COMMENTED')];
    expect(stages(await one({ 'pulls/1/reviews': asked }))).toEqual([1, 3, 2, 5, undefined]);
    const after = [reviewed(17, 'APPROVED'), reviewed(11, 'COMMENTED')];
    expect(stages(await one({ 'pulls/1/reviews': after }))).toEqual([1, 3, 0, 7, undefined]);
  });

  test('本人、ボット、消えたアカウント、入った後のレビューは数えない', async () => {
    const page = await one({
      'pulls/1/reviews': [
        reviewed(19, 'COMMENTED', { login: 'someone' }),
        reviewed(19, 'APPROVED', { login: 'ai[bot]', type: 'Bot' }),
        reviewed(19, 'APPROVED', { login: '' }),
        reviewed(9, 'APPROVED'),
      ],
    });
    expect(stages(page)).toEqual([1, undefined, undefined, undefined, 10]);
    expect(stat(page, 'ボットや AI がレビューした PR')).toBe(100);
  });

  test('入った PR が無い区切りを、0 時間と描かない', async () => {
    const page = await read({ pulls: [pull, { ...pull, opened: 8, merged: 3 }] });
    const line = page.sections[0]?.panels.find(({ type }) => type === 'line');
    expect(line?.type === 'line' ? line.points.map(({ value }) => value) : []).toEqual([11, 6]);
  });
});

describe('レビュー', () => {
  test('往復は見た版の数。返すまでは、コミットか返事の早いほう', async () => {
    const page = await one({
      'pulls/1/reviews': [
        reviewed(17, 'CHANGES_REQUESTED', {}, 'a'),
        reviewed(16.5, 'COMMENTED', {}, 'a'),
        reviewed(12, 'APPROVED', {}, 'b'),
      ],
      'issues/comments': [
        comment(18, { login: 'someone' }),
        comment(16, {}),
        comment(15, { login: 'someone' }),
      ],
    });
    expect(stat(page, 'レビューの往復')).toBe(2);
    expect(stat(page, 'レビューに返すまで')).toBe(2);
    expect(stat(page, '直しを頼まれた PR')).toBe(100);
  });

  test('いきなり承認された PR には、返すまでの時間が無い', async () => {
    const page = await one({
      'pulls/1/reviews': [reviewed(17, 'APPROVED')],
      'issues/comments': [comment(15, { login: 'someone' })],
    });
    expect(stat(page, 'レビューに返すまで')).toBeNull();
  });

  test('集まり具合は出すが、人の名前は出さない', async () => {
    const page = await read({
      pulls: [pull, pull, pull, pull],
      more: {
        'pulls/1/reviews': [
          reviewed(17, 'COMMENTED', { login: 'himitsu' }),
          reviewed(16, 'APPROVED', { login: 'himitsu' }),
        ],
        'pulls/2/reviews': [reviewed(17, 'APPROVED', { login: 'himitsu' })],
        'pulls/3/reviews': [
          reviewed(17, 'APPROVED', { login: 'himitsu' }),
          reviewed(16, 'APPROVED', { login: 'naisho' }),
        ],
      },
    });
    expect(stat(page, 'いちばん多く見た人に集まった割合')).toBe(75);
    expect(stat(page, 'ほかの人がレビューした PR')).toBe(75);
    expect(JSON.stringify(page)).not.toMatch(/himitsu|naisho/u);
  });

  test('レビューを使っていなければ、時間も往復も出さず、そう書く', async () => {
    const page = await one({});
    expect(stat(page, 'レビューの往復')).toBeUndefined();
    expect(JSON.stringify(page)).toContain('ほかの人のレビューは 1 つも無い');
    expect(page.findings.map(({ text }) => text).join(',')).not.toContain('レビューした');
  });
});
