/** PR の状態（pulls）と、Issue の状態（issue-states） */
import { describe, expect, test } from 'bun:test';

import type { ReviewData } from '../src/data/types.ts';
import { issueStates, pulls, type Run } from '../src/index.ts';
import { periodOf } from '../src/period.ts';
import { grid } from '../src/plugins/shared.ts';
import { ciOf, type Signs, verdictOf, waitOf } from '../src/plugins/waiting.ts';
import { DAY, HOUR } from '../src/time.ts';
import { ago, type FakePull, NOW } from './fakeGitHub.ts';
import { page, panelsOf, rows, stat } from './page.ts';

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

describe('Issue の状態', () => {
  const person = (login: string, type = 'User') => ({ login, type });
  const issue = (number: number, opened: number, closed: number | null, more = {}) => ({
    number,
    state: closed === null ? 'open' : 'closed',
    created_at: ago(opened),
    updated_at: ago(closed ?? opened),
    closed_at: closed === null ? null : ago(closed),
    user: person('aki'),
    comments: 0,
    labels: [],
    ...more,
  });
  const said = (id: number, number: number, login: string, at: number, type = 'User') => ({
    id,
    user: person(login, type),
    created_at: ago(at),
    issue_url: `https://api.github.com/repos/acme/web/issues/${number}`,
  });
  const read = () =>
    page(
      { pulls: [{ title: 'a', opened: 40, body: 'Closes #12' }] },
      issueStates,
      {
        issues: [
          issue(11, 48, 12, { state_reason: 'completed' }),
          issue(12, 40, null, { labels: [{ name: 'bug' }], comments: 2 }),
          issue(13, 10, null, { comments: 2 }),
          issue(14, 9, null, { comments: 3 }),
          issue(15, 8, 6, { state_reason: 'not_planned' }),
        ],
        // 12 は本人とボットだけ、13 は 4 時間後に返事、14 は 1 つしか読めていない
        'issues/comments': [
          said(1, 12, 'aki', 39),
          said(2, 12, 'helper[bot]', 38, 'Bot'),
          said(3, 13, 'ben', 6),
          said(4, 13, 'ben', 5),
          said(5, 14, 'aki', 8),
        ],
      },
      { bucket: 'hour' },
    );

  test('返事が無いのは、ほかの人が書いていないと言い切れるものだけ', async () => {
    const got = await read();
    expect(stat(got, '開いている Issue')).toBe(3);
    expect(stat(got, '返事の無い Issue')).toBe(1);
    expect(rows(got, '返事の無い Issue')).toEqual([['#12', '40時間', '40時間', 1]]);
    expect(stat(got, '最初の返事まで')).toBe(4);
  });

  test('開いた数と閉じた数、閉じるまでの時間、ラベル', async () => {
    const got = await read();
    expect(stat(got, '開いた Issue')).toBe(3);
    expect(stat(got, '閉じた Issue')).toBe(2);
    expect(stat(got, '閉じるまでの時間')).toBe(0.8);
    const labels = panelsOf(got).find((p) => p.type === 'bars' && p.title.includes('ラベル'));
    expect(labels).toMatchObject({
      points: [
        { label: 'ラベル無し', value: 2 },
        { label: 'bug', value: 1 },
      ],
    });
    // 棒を全部足すと、件数に戻る
    const bars = panelsOf(got).flatMap((p) =>
      p.type === 'bars' && p.title.includes('ごとの、開いた') ? [p.points] : [],
    )[0];
    expect(bars?.reduce((n, { value }) => n + value, 0)).toBe(5);
  });

  test('Issue が無ければ、何も出さない', async () => {
    const got = await page({ pulls: [{ title: 'a', opened: 4 }] }, issueStates, { issues: [] });
    expect(got.sections).toEqual([]);
  });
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
