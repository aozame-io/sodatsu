import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { landingsOf } from '../src/github/landed.ts';
import { build, direct, type MainCommitData, type Page } from '../src/index.ts';
import { ago, fakeGitHub, type FakeRepo, NOW } from './fakeGitHub.ts';
import { must } from './must.ts';

const made: string[] = [];
afterAll(() => Promise.all(made.map((dir) => rm(dir, { recursive: true }))));

describe('PR で入ったものと、直接入れたものを分ける', () => {
  /** 古い順に [sha, 文, 親] を書く。親を省くと 1 つ前 */
  const history = (
    ...rows: [sha: string, message: string, parents?: string[]][]
  ): MainCommitData[] =>
    rows
      .map(([sha, message, parents], i) => ({
        sha,
        message,
        parents: parents ?? (i === 0 ? [] : [must(rows[i - 1])[0]]),
        merge: (parents?.length ?? 1) > 1,
        author: null,
        authorName: '',
        authoredAt: i,
        committedAt: i,
      }))
      .toReversed();
  const pull = (number: number, mergeSha: string, commits: [sha: string, message: string][]) => ({
    number,
    merged: 1,
    mergeSha,
    commits: commits.map(([sha, message]) => ({ sha, message, merge: false, at: 0 })),
  });
  const of = (commits: MainCommitData[], pulls: ReturnType<typeof pull>[]) =>
    landingsOf(commits, pulls).map(({ commit, pull: number }) => [commit.sha, number]);

  test('マージのコミットは 1 回と数え、中のコミットは数えない', () => {
    const commits = history(
      ['a', '始め'],
      ['x', '足す'],
      ['m', '取り込む', ['a', 'x']],
      ['b', '直す'],
    );
    expect(of(commits, [pull(1, 'm', [['x', '足す']])])).toEqual([
      ['a', null],
      ['m', 1],
      ['b', null],
    ]);
  });

  test('squash は 1 つ。rebase は、文が PR と同じ間だけ PR のもの', () => {
    const commits = history(
      ['a', '1'],
      ['b', '2'],
      ['s', '足す'],
      ['r1', 'い'],
      ['r2', 'ろ'],
      ['c', '3'],
    );
    expect(
      of(commits, [
        pull(1, 's', [
          ['p', 'あ'],
          ['q', 'う'],
        ]),
        pull(2, 'r2', [
          ['t', '消えた'],
          ['u', 'い'],
          ['v', 'ろ'],
        ]),
      ]),
    ).toEqual([
      ['a', null],
      ['b', null],
      ['s', 1],
      ['r1', 2],
      ['r2', 2],
      ['c', null],
    ]);
  });

  test('手元でマージして送った PR と、早送りで入った PR も分かる', () => {
    const commits = history(
      ['a', '1'],
      ['x', '足す'],
      ['m', "Merge branch 'x'", ['a', 'x']],
      ['y', '早送り'],
    );
    expect(of(commits, [pull(1, '', [['x', '足す']]), pull(2, '', [['y', '早送り']])])).toEqual([
      ['a', null],
      ['m', 1],
      ['y', 2],
    ]);
  });

  test('読めていない PR は、GitHub が付けた文で分かる。番号に触れただけの文は、直接のまま', () => {
    const commits = history(
      ['a', '足す (#12)\n\n本文'],
      ['b', 'Merge pull request #13 from a/b\n\n題名'],
      ['c', '#14 を直す'],
      ['d', '戻す (#15) の続き'],
    );
    expect(of(commits, [])).toEqual([
      ['a', 12],
      ['b', 13],
      ['c', null],
      ['d', null],
    ]);
  });
});

describe('レポート', () => {
  const commit = (i: number, hours: number, message: string, more: object = {}) => ({
    sha: `c${i}`,
    parents: i === 0 ? [] : [{ sha: `c${i - 1}` }],
    author: { login: 'aki', type: 'User' },
    commit: { message, author: { date: ago(hours) }, committer: { date: ago(hours) } },
    ...more,
  });
  const read = async (repo: FakeRepo, over: object = {}): Promise<Page> => {
    const cache = await mkdtemp(join(tmpdir(), 'sodatsu-direct-'));
    made.push(cache);
    const { api } = fakeGitHub({ 'acme/web': repo });
    const report = await build(
      { repos: ['acme/web'], plugins: [direct], ...over },
      { api, now: NOW, cache },
    );
    expect(report.failures).toEqual([]);
    return report.pages[0] as Page;
  };
  const table = (page: Page, title: string) => {
    const found = page.sections[0]?.panels.find(
      (p) => p.type === 'table' && p.title.startsWith(title),
    );
    return found?.type === 'table' ? found.rows : [];
  };
  const mixed: FakeRepo = {
    pulls: [{ title: '✨ 足す', opened: 6, merged: 5, main: 'success' }],
    more: {
      commits: [
        commit(4, 2, '🐛 直す\n\nCo-Authored-By: Claude <noreply@anthropic.com>'),
        commit(3, 3, 'chore: 依存を上げる', { author: { login: 'renovate[bot]', type: 'Bot' } }),
        { ...commit(2, 5, '✨ 足す'), sha: 'web-merge-1' },
        commit(1, 7, '🐛 直す'),
        commit(0, 9, '始め'),
      ].map((row, i) => (i === 1 ? { ...row, parents: [{ sha: 'web-merge-1' }] } : row)),
    },
    releases: [1],
  };

  test('割合、観点、誰が。最初のコミットは除き、名前は書かない', async () => {
    const page = await read(mixed);
    expect(page.sections[0]?.panels[0]).toMatchObject({ type: 'stat', value: 75 });
    expect(table(page, '入れ方ごと').map((row) => row.slice(0, 4))).toEqual([
      ['PR', 1, 0, 1],
      ['直接', 3, null, 0],
    ]);
    expect(table(page, '直接入れたのは誰か').map((row) => row.slice(0, 2))).toEqual([
      ['人だけ', 1],
      ['AI と', 1],
      ['ボット', 1],
    ]);
    expect(page.notes.join(',')).toContain('変更 4 個のうち 3 個（75%）は PR を使っていない');
    expect(JSON.stringify(page.sections)).not.toMatch(/aki|renovate/u);
  });

  test('PR だけで進めていれば、何も出さない', async () => {
    const page = await read({
      ...mixed,
      more: { commits: [{ ...commit(1, 5, '✨ 足す'), sha: 'web-merge-1' }, commit(0, 9, '始め')] },
    });
    expect(page.sections).toEqual([]);
    expect(page.notes).toEqual([]);
  });

  test('PR が 1 本も無くても、コミットで期間を決める', async () => {
    const commits = [commit(1, 24 * 40, '🐛 直す'), commit(0, 24 * 60, '始め')];
    const { api } = fakeGitHub({ 'acme/web': { more: { commits } } });
    const cache = await mkdtemp(join(tmpdir(), 'sodatsu-direct-'));
    made.push(cache);
    const report = await build({ repos: ['acme/web'] }, { api, now: NOW, cache });
    expect(report.failures).toEqual([]);
    expect(report.period.bucket).toBe('day');
    expect(report.pages[0]?.sections.map(({ plugin }) => plugin)).toContain('direct');
  });

  test('PR を途中からしか読んでいなければ、その前は数えない', async () => {
    const page = await read(
      { ...mixed, pulls: [{ title: '古い', opened: 9, merged: 8 }, ...(mixed.pulls ?? [])] },
      { maxPulls: 1 },
    );
    // にせの番号がずれるので、2 本目のマージは web-merge-2
    expect(page.notes.join(',')).toContain('変更 3 個のうち 3 個');
  });
});
