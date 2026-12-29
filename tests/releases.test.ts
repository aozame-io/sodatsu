import { describe, expect, test } from 'bun:test';

import type { Graph } from '../src/github/client.ts';
import { issues, releaseContents } from '../src/index.ts';
import { closesOf, forecast } from '../src/plugins/issues.ts';
import { isPre } from '../src/plugins/releaseContents.ts';
import { ago } from './fakeGitHub.ts';
import { page, stat, rows, panelsOf } from './page.ts';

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

  test('タグが多くて全部は読めなければ、版の新しい方を読む', async () => {
    const tags = Array.from({ length: 60 }, (_, i) => ({
      name: `v1.${i}`,
      commit: { sha: `t${i}` },
    }));
    const dates = tags.map(({ commit }, i) => [
      `commits/${commit.sha}`,
      { commit: { committer: { date: ago(100 - i) } } },
    ]);
    const got = await page({ pulls }, releaseContents, {
      releases: [],
      tags,
      ...(Object.fromEntries(dates) as Record<string, object>),
    });
    const shown = rows(got, 'リリースごと').map(([tag]) => tag);
    expect(shown).toEqual(Array.from({ length: 15 }, (_, i) => `v1.${59 - i}`));
  });

  test('GraphQL が使えれば、別のブランチのタグが 50 個を越えても、全部の時刻を読む', async () => {
    const at = (i: number) => ({ oid: `t${i}`, committedDate: ago(200 - i) });
    // 半分は注釈つきのタグで、もう 1 つ先がコミット
    const nodes = Array.from({ length: 120 }, (_, i) => ({
      name: `v1.${i}`,
      target: i % 2 === 0 ? at(i) : { target: at(i) },
    }));
    const graph: Graph = async (_, { after }) => ({
      data: {
        repository: {
          refs:
            after === undefined
              ? { nodes: nodes.slice(0, 100), pageInfo: { hasNextPage: true, endCursor: 'x' } }
              : { nodes: nodes.slice(100), pageInfo: { hasNextPage: false, endCursor: null } },
        },
      },
    });
    const got = await page({}, releaseContents, { releases: [] }, {}, graph);
    expect(panelsOf(got)[0]).toMatchObject({
      value: 120,
      hint: expect.not.stringContaining('読んでいない') as string,
    });
    expect(rows(got, 'リリースごと')[0]?.[0]).toBe('v1.119');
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
