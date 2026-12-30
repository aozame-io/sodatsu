/** Issue の状態（issue-states） */
import { describe, expect, test } from 'bun:test';

import { issueStates } from '../src/index.ts';
import { ago } from './fakeGitHub.ts';
import { page, panelsOf, rows, stat, table } from './page.ts';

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

  test('Issue の表: 返事があるかは、分からなければ空にする', async () => {
    const got = await read();
    expect(
      table(got, 'issues').map((row) => [row['number'], row['answered'], row['reason']]),
    ).toEqual([
      [11, false, '終わった'],
      [12, false, null],
      [13, true, null],
      [14, null, null],
      [15, false, 'やらない'],
    ]);
    expect(table(got, 'open-issues').map(({ number, pulls: count }) => [number, count])).toEqual([
      [12, 1],
      [13, 0],
      [14, 0],
    ]);
    expect(table(got, 'issue-moves')).toHaveLength(7);
    expect(table(got, 'issue-labels').map(({ number, label }) => [number, label])).toEqual([
      [12, 'bug'],
      [13, 'ラベル無し'],
      [14, 'ラベル無し'],
    ]);
  });

  test('Issue が無ければ、何も出さない', async () => {
    const got = await page({ pulls: [{ title: 'a', opened: 4 }] }, issueStates, { issues: [] });
    expect(got.sections).toEqual([]);
  });
});
