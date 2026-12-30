/** PR の状態（pulls） */
import { describe, expect, test } from 'bun:test';

import type { ReviewData } from '../src/data/types.ts';
import { pulls, type Run } from '../src/index.ts';
import { periodOf } from '../src/period.ts';
import { grid } from '../src/plugins/shared.ts';
import { ciOf, type Signs, verdictOf, waitOf } from '../src/plugins/waiting.ts';
import { DAY, HOUR } from '../src/time.ts';
import { ago, type FakePull, NOW } from './fakeGitHub.ts';
import { page, panelsOf, rows, stat, table } from './page.ts';

const run = (sha: string, workflow: string, conclusion: string) =>
  ({ sha, workflow, conclusion }) as Run;

describe('何を待っているか', () => {
  const signs = (over: Partial<Signs>, own: Partial<Signs['pull']> = {}): Signs => ({
    pull: {
      draft: false,
      mergeable: 'clean',
      requestedReviewers: [],
      requestedTeams: [],
      ...own,
    },
    ci: '通った',
    stacked: false,
    approved: false,
    sentBack: false,
    again: false,
    ...over,
  });

  test('2 つ以上あれば、先に片付けるものを言う', () => {
    expect(waitOf(signs({ ci: '落ちた' }, { draft: true, mergeable: 'dirty' }))).toBe('下書き');
    expect(waitOf(signs({ ci: '落ちた' }, { mergeable: 'dirty' }))).toBe('コンフリクト');
    expect(waitOf(signs({ ci: '落ちた', stacked: true }))).toBe('CI が落ちている');
    expect(waitOf(signs({ stacked: true }))).toBe('ほかの PR を待っている');
    expect(waitOf(signs({ ci: '動いている' }, { requestedTeams: ['core'] }))).toBe(
      'CI を待っている',
    );
  });

  test('頼んだレビューは、誰かが承認すれば待っていない', () => {
    expect(waitOf(signs({}, { requestedReviewers: ['ben'] }))).toBe('レビューを待っている');
    expect(waitOf(signs({ approved: true }, { requestedReviewers: ['ben'] }))).toBe('マージできる');
  });

  test('GitHub がまだ計算していなければ、マージできるとは言わない', () => {
    expect(waitOf(signs({}, { mergeable: 'unknown' }))).toBe('分からない');
    expect(waitOf(signs({}, { mergeable: null }))).toBe('分からない');
    expect(waitOf(signs({}, { mergeable: 'blocked' }))).toBe('マージの条件を待っている');
  });

  test('CI は、最新のコミットの、ワークフローごとの最後の回で決める', () => {
    expect(ciOf('b', [run('a', 'CI', 'failure')])).toBe('無い');
    expect(ciOf('b', [run('b', 'CI', 'failure'), run('b', 'CI', 'success')])).toBe('通った');
    expect(ciOf('b', [run('b', 'CI', 'failure'), run('b', 'lint', 'success')])).toBe('落ちた');
    expect(ciOf('b', [run('b', 'CI', 'success'), run('b', 'e2e', 'action_required')])).toBe(
      '動いている',
    );
    expect(ciOf('', [run('', 'CI', 'success')])).toBe('無い');
  });

  test('直しを頼まれた後にコミットを足したら、もう一度見てもらうのを待っている', () => {
    const review = (login: string, state: string, sha: string, at: number): ReviewData => ({
      id: at,
      number: 1,
      author: { login, bot: false },
      state,
      sha,
      submittedAt: at,
    });
    const pull = { author: { login: 'aki', bot: false }, headSha: 'b' };
    const none = { approved: false, sentBack: false, again: false };
    expect(verdictOf(pull, [review('ben', 'CHANGES_REQUESTED', 'b', 1)])).toEqual({
      ...none,
      sentBack: true,
    });
    expect(verdictOf(pull, [review('ben', 'CHANGES_REQUESTED', 'a', 1)])).toEqual({
      ...none,
      again: true,
    });
    // コメントでは判定は変わらず、後の承認で変わる。自分のレビューは数えない
    const asked = [review('ben', 'CHANGES_REQUESTED', 'b', 1), review('ben', 'COMMENTED', 'b', 2)];
    expect(verdictOf(pull, asked).sentBack).toBe(true);
    expect(verdictOf(pull, [...asked, review('ben', 'APPROVED', 'b', 3)])).toEqual({
      ...none,
      approved: true,
    });
    expect(verdictOf(pull, [review('aki', 'APPROVED', 'b', 1)])).toEqual(none);
  });
});

test('PR の状態: 開いているものだけを、長く動いていない順に並べる', async () => {
  const open: FakePull[] = [
    { title: 'a', opened: 24 * 20, branch: 'a', mergeable: 'clean' },
    { title: 'b', opened: 48, branch: 'b', mergeable: 'dirty' },
    { title: 'c', opened: 24, branch: 'c', ci: ['failure'], mergeable: 'unstable' },
    { title: 'd', opened: 30, merged: 29 },
    {
      title: 'e',
      opened: 24 * 9,
      branch: 'e',
      mergeable: 'blocked',
      more: { requested_reviewers: [{ login: 'ben' }] },
    },
  ];
  const got = await page({ pulls: open }, pulls, {
    'pulls/5/reviews': [
      {
        id: 1,
        state: 'COMMENTED',
        user: { login: 'ben', type: 'User' },
        commit_id: 'web-head-5',
        submitted_at: ago(12),
      },
    ],
  });
  expect(rows(got, '開いている PR（')).toEqual([
    ['#1', 'マージできる', '20日', '20日', 10],
    ['#2', 'コンフリクト', '2日', '2日', 10],
    ['#3', 'CI が落ちている', '24時間', '24時間', 10],
    ['#5', 'レビューを待っている', '9日', '12時間', 10],
  ]);
  expect(stat(got, '開いてからの長さ')).toBe(5.5);
  expect(stat(got, 'すぐマージできる PR')).toBe(1);
  expect(stat(got, '止まっている PR')).toBe(1);
  const texts = panelsOf(got).flatMap((panel) => (panel.type === 'text' ? [panel.text] : []));
  expect(texts.join('')).toContain('の時点の状態');
});

test('PR の表: 全部の PR、開いているもの、動き', async () => {
  const got = await page(
    {
      pulls: [
        { title: 'a', opened: 48, merged: 24, labels: ['bug', 'ui'] },
        { title: 'b', opened: 36, body: 'Closes #9', mergeable: 'dirty' },
      ],
    },
    pulls,
    {
      'pulls/1/reviews': [
        { id: 1, state: 'APPROVED', user: { login: 'ben', type: 'User' }, submitted_at: ago(25) },
      ],
    },
  );
  expect(table(got, 'pulls')).toMatchObject([
    { number: 1, state: '入った', wait: 1440, labels: 'bug、ui', reviewed: true },
    { number: 2, state: '開いている', wait: null, merged: null, reviewed: false },
  ]);
  expect(table(got, 'open-pulls')).toMatchObject([
    {
      number: 2,
      wait: 'コンフリクト',
      age: 1.5,
      closes: 1,
      url: 'https://github.com/acme/web/pull/2',
    },
  ]);
  expect(table(got, 'pull-moves').map(({ number, what }) => [number, what])).toEqual([
    [1, '開いた'],
    [1, 'マージした'],
    [2, '開いた'],
  ]);
  // 人ごとに数えられる列は入れない
  expect(JSON.stringify(got.tables)).not.toContain('someone');
});

test('表は、公開のレポートに入れない', async () => {
  const got = await page(
    { pulls: [{ title: '秘密', opened: 5 }] },
    pulls,
    {},
    { audience: 'public' },
  );
  expect(got.sections).toHaveLength(1);
  expect(got.tables).toEqual([]);
});

test('開いて 1 日に届かない PR だけなら、長さを 0日ではなく時間で出す', async () => {
  const got = await page({ pulls: [{ title: 'a', opened: 5 }] }, pulls);
  expect(panelsOf(got)[0]).toMatchObject({ value: 5, unit: '時間' });
});

test('グラフの区切りは、長い期間でも 60 くらいまでで、境目のものを 1 回だけ数える', () => {
  const period = { ...periodOf(NOW, 9, 'week') };
  const years = grid(NOW - 900 * DAY, period);
  expect(years.label).toBe('3週間');
  expect(years.ticks.length).toBeLessThanOrEqual(61);
  const short = grid(NOW - 5 * HOUR, { ...period, bucket: 'hour' });
  expect(short.label).toBe('1時間');
  const [first, second] = short.ticks;
  expect(first?.span[1]).toBe(second?.span[0]);
});
