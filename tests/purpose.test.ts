import { describe, expect, test } from 'bun:test';

import { byBranch, byFiles, byLabels, byWords, doubtsOf, judge } from '../src/plugins/purpose.ts';
import { defaultCategories, viewpointOf } from '../src/rules.ts';

const code = ['src/a.ts'];
const pr = (
  title: string,
  over: { labels?: string[]; files?: string[]; branch?: string } = {},
) => ({
  title,
  viewpoint: viewpointOf(title),
  labels: over.labels ?? [],
  branch: over.branch ?? 'patch-1',
  files: (over.files ?? code).map((name) => ({ name, additions: 1, deletions: 0 })),
});
const files = (...names: string[]) =>
  byFiles(
    names.map((name) => ({ name, additions: 1, deletions: 0 })),
    defaultCategories,
  )?.purpose ?? null;
const see = (
  title: string,
  { closing = [], ...over }: Parameters<typeof pr>[1] & { closing?: string[] } = {},
) => {
  const { purpose, by } = judge(pr(title, over), closing);
  return [purpose, by];
};

describe('手がかり', () => {
  test('ラベルは単語で見る。食い違うものと、そうだと言っていないものは使わない', () => {
    const of = (...labels: string[]) => byLabels(labels)?.purpose ?? null;
    expect(
      ['type: bug', 'C-bug', 'PR: New Feature', 'documentation', 'dependencies'].map((label) =>
        of(label),
      ),
    ).toEqual(['直し', '直し', '新しい機能', 'ドキュメント', '保守と改善']);
    expect(
      ['debugger', 'not a bug', 'needs-tests', 'prefix', 'area/router'].map((label) => of(label)),
    ).toEqual([null, null, null, null, null]);
    expect(of('bug', 'enhancement')).toBeNull();
    expect(of('bug', 'area/router', 'fix')).toBe('直し');
  });

  test('ファイルは、全部がそろっているときだけ', () => {
    expect(files('docs/a.md', 'packages/ui/README.md', '.changeset/x.md')).toBe('ドキュメント');
    expect(files('.github/workflows/ci.yml', 'package.json', 'bun.lock', 'src/a.test.ts')).toBe(
      '保守と改善',
    );
    expect(files('docs/a.md', 'src/a.ts')).toBeNull();
    expect(files('packages/a/CHANGELOG.md', 'packages/a/package.json')).toBe('保守と改善');
    expect(files('website/index.tsx')).toBeNull();
    expect(files()).toBeNull();
  });

  test('ブランチは、先頭か、名前の後の単語', () => {
    const of = (name: string) => byBranch(name)?.purpose ?? null;
    expect(['fix/login', 'alice/feat-x', 'docs', 'dependabot/npm/a', 'renovate/a'].map(of)).toEqual(
      ['直し', '新しい機能', 'ドキュメント', '保守と改善', '保守と改善'],
    );
    expect(['patch-1', 'main', 'login-fix', 'prefix/a', 'my-test-branch'].map(of)).toEqual([
      null,
      null,
      null,
      null,
      null,
    ]);
  });

  test('題名は書き出しの動詞だけ。どれにもなる言葉は使わない', () => {
    const of = (title: string) => byWords(title)?.purpose ?? null;
    expect(
      ['Fix crash', '[parser] Fixes x', 'core: bump z', 'ログインの不具合を直す'].map(of),
    ).toEqual(['直し', '直し', '保守と改善', '直し']);
    expect(
      [
        'Update x',
        'Remove y',
        'Add z',
        '検索を追加',
        'Address z',
        'Fixture for a',
        'Do not fix',
      ].map(of),
    ).toEqual([null, null, null, null, null, null, null]);
  });
});

test('強い手がかりから順に使う', () => {
  expect(see('feat: x', { labels: ['bug'] })).toEqual(['新しい機能', '題名の印']);
  expect(see('Bump x', { labels: ['bug'], branch: 'feat/x' })).toEqual(['直し', 'ラベル']);
  expect(see('Bump x', { branch: 'feat/x', closing: ['type: bug'] })).toEqual([
    '新しい機能',
    'ブランチの名前',
  ]);
  expect(see('Bump x', { closing: ['type: bug'] })).toEqual(['直し', 'Issue や課題のラベル']);
  expect(see('Bump x', { closing: ['bug', 'enhancement'] })).toEqual(['保守と改善', '題名の動詞']);
  expect(see('Fix typo', { files: ['README.md'] })).toEqual(['ドキュメント', '変えたファイル']);
  expect(see('Change x', { files: ['package.json'] })).toEqual(['保守と改善', '変えたファイル']);
});

test('ファイルと動詞が食い違うか、何も無ければ「その他」に残す', () => {
  expect(see('Fix types', { files: ['package.json'] })).toEqual(['その他', '手がかりが食い違う']);
  expect(see('Update x')).toEqual(['その他', '手がかりが無い']);
});

describe('リポジトリごとの答え合わせ', () => {
  const list = (right: number, wrong: number) => [
    ...Array.from({ length: right }, () => ({
      pr: pr('x', { labels: ['bug'], branch: 'fix/x' }),
      closing: [],
    })),
    ...Array.from({ length: wrong }, () => ({
      pr: pr('x', { labels: ['feature'], branch: 'fix/x' }),
      closing: [],
    })),
  ];

  test('書いた人の印と 8 割も合わない手がかりは使わない。10 本に届かなければ疑わない', () => {
    expect(doubtsOf(list(7, 3))).toEqual([
      { by: 'ブランチの名前', purpose: '直し', right: 7, count: 10 },
    ]);
    expect(doubtsOf(list(8, 2))).toEqual([]);
    expect(doubtsOf(list(0, 9))).toEqual([]);
  });

  test('ラベルも、題名の印と合わなければ使わず、答え合わせの答えにもしない', () => {
    const area = { labels: ['feat: css'], branch: 'fix/x' };
    const doubts = doubtsOf([
      ...Array.from({ length: 10 }, () => ({ pr: pr('fix: x', area), closing: [] })),
      ...Array.from({ length: 10 }, () => ({ pr: pr('x', area), closing: [] })),
    ]);
    expect(doubts).toEqual([{ by: 'ラベル', purpose: '新しい機能', right: 0, count: 10 }]);
    expect(judge(pr('x', area), [], defaultCategories, doubts)).toMatchObject({
      purpose: '直し',
      by: 'ブランチの名前',
    });
  });

  test('疑うのは、その手がかりのその分け方だけ。次の手がかりで決める', () => {
    const doubts = doubtsOf(list(5, 5));
    const of = (title: string, branch: string) =>
      judge(pr(title, { branch }), [], defaultCategories, doubts);
    expect(of('x', 'fix/x').by).toBe('手がかりが無い');
    expect(of('Refactor x', 'fix/x')).toMatchObject({ purpose: '保守と改善', by: '題名の動詞' });
    expect(of('x', 'docs/x')).toMatchObject({ purpose: 'ドキュメント', by: 'ブランチの名前' });
    expect(
      judge(pr('x', { labels: ['bug'], branch: 'fix/x' }), [], defaultCategories, doubts).by,
    ).toBe('ラベル');
  });
});
