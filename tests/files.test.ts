import { describe, expect, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { demoClone } from '../scripts/demoClone.ts';
import { blobsIn, changesIn, treeIn } from '../src/data/git.ts';
import { dependencies, fileChanges, files, type Page, type Panel } from '../src/index.ts';
import { bytesText, foldersOf, moments } from '../src/plugins/fileParts.ts';
import { languageOf } from '../src/plugins/languages.ts';
import { must } from './must.ts';
import { run, stat } from './run.ts';
import { temp } from './temp.ts';

const DAY = 86_400_000;
const NOW = Date.parse('2026-06-10T00:00:00Z');

/** 決めた時刻にコミットするクローン */
async function clone() {
  const dir = await temp();
  const git = (days: number, ...args: string[]): void => {
    const date = new Date(NOW - days * DAY).toISOString();
    execFileSync('git', ['-c', 'commit.gpgsign=false', ...args], {
      cwd: dir,
      env: {
        ...process.env,
        GIT_AUTHOR_DATE: date,
        GIT_COMMITTER_DATE: date,
        GIT_AUTHOR_NAME: 't',
        GIT_AUTHOR_EMAIL: 't@example.com',
        GIT_COMMITTER_NAME: 't',
        GIT_COMMITTER_EMAIL: 't@example.com',
      },
    });
  };
  const put = async (path: string, text: string | Uint8Array): Promise<void> => {
    await mkdir(join(dir, path, '..'), { recursive: true });
    await writeFile(join(dir, path), text);
  };
  const commit = (days: number): void => {
    git(days, 'add', '-A');
    git(days, 'commit', '-q', '-m', '変える');
  };
  git(0, 'init', '-q', '-b', 'main');
  return { dir, git, put, commit };
}
const table = (page: Page | undefined, title: string) => {
  const panels = (page?.sections ?? []).flatMap((section) => [...section.panels]);
  const found = panels.find((p) => 'title' in p && p.title === title);
  return (found as Extract<Panel, { type: 'table' }> | undefined)?.rows;
};
const lines = (count: number): string => '行\n'.repeat(count);

describe('クローンを読む', () => {
  test('日本語の名前、空のファイル、文字でないものも、大きさと行数を取り違えない', async () => {
    const { dir, put, commit } = await clone();
    await put('文書/案 1.md', '一\n二');
    await put('empty.txt', '');
    await put('image.png', new Uint8Array([1, 0, 2]));
    commit(1);
    const tree = await treeIn(dir);
    expect(tree.map(({ path, bytes, lines: count }) => [path, bytes, count])).toEqual([
      ['empty.txt', 0, 0],
      ['image.png', 3, null],
      ['文書/案 1.md', 7, 2],
    ]);
    expect(await blobsIn(dir, [must(tree[2]).blob, must(tree[0]).blob])).toEqual(['一\n二', '']);
  });

  test('名前が変わっても、前の変更を今の名前に数える。同じ名前で作り直したものとは混ぜない', async () => {
    const { dir, git, put, commit } = await clone();
    await put('a.ts', lines(20));
    commit(9);
    git(8, 'mv', 'a.ts', 'b.ts');
    commit(8);
    await put('a.ts', '別のもの\n');
    commit(7);
    await put('b.ts', lines(21));
    commit(6);
    const { landed, changes } = await changesIn(dir);
    expect(landed.map(({ at }) => (NOW - at) / DAY)).toEqual([6, 7, 8, 9]);
    expect(changes.map(({ path, additions }) => [path, additions])).toEqual([
      ['b.ts', 1],
      ['a.ts', 1],
      ['b.ts', 0],
      ['b.ts', 20],
    ]);
  });
});

test('クローンがあれば、行、増え方、長いファイル、触られていないファイルを出す', async () => {
  const { dir, put, commit } = await clone();
  await put('src/old.ts', lines(10));
  await put('src/long.ts', lines(400));
  await put('bun.lock', lines(9000));
  commit(300);
  await put('src/long.ts', lines(600));
  await put('src/copy.ts', lines(10));
  commit(0.5);
  const { report } = await run(
    { 'acme/web': { pulls: [{ title: '✨ a', opened: 9, merged: 5 }] } },
    {
      audience: 'internal',
      repos: [{ repo: 'acme/web', clone: dir }],
      plugins: [files, fileChanges],
    },
  );
  expect(report.failures).toEqual([]);
  const [page] = report.pages;
  expect(stat(page, 'ファイル')).toBe(4);
  // 生成物の 9,000 行は入らない
  expect(stat(page, '行')).toBe(620);
  expect(stat(page, '長いファイル')).toBe(1);
  expect(stat(page, '中身が同じファイル')).toBe(1);
  expect(table(page, 'よく変わるファイル')?.[0]).toEqual(['src/long.ts', 1, 2, 600, 600]);
  expect(stat(page, '180 日より長く変わっていないファイル')).toBe(33.3);
  const totals = must(page)
    .sections.flatMap(({ panels }) => [...panels])
    .flatMap((p) => (p.type === 'stacked' ? p.points.map(({ values }) => values[0]) : []));
  expect(totals[0]).toBe(410);
  expect(totals.at(-1)).toBe(620);
  // ボードで集計するための表。変わった回数と、最後に変わった日も入る
  const tables = new Map(must(page).tables.map((one) => [one.id, one.rows]));
  expect([...tables.keys()]).toEqual(['files', 'code-size', 'file-changes']);
  expect(tables.get('files')?.find(([path]) => path === 'src/long.ts')).toEqual([
    'src/long.ts',
    'src/',
    '製品コード',
    'TypeScript',
    600,
    2.4,
    2,
    NOW - DAY / 2,
    'https://github.com/acme/web/blob/main/src/long.ts',
  ]);
  expect(tables.get('file-changes')).toHaveLength(5);
});

test('クローンが無ければ、GitHub から大きさだけを取り、行数は出さず、そう書く', async () => {
  const blob = (path: string, size: number, sha: string) => ({ type: 'blob', path, size, sha });
  const manifest = {
    dependencies: { a: '^1.0.0', own: 'workspace:*' },
    devDependencies: { b: '2' },
  };
  const { report } = await run(
    {
      'acme/web': {
        pulls: [{ title: '✨ a', opened: 9, merged: 5 }],
        tree: [
          { type: 'tree', path: 'src', sha: 't' },
          blob('src/a.ts', 2000, 'x'),
          blob('package.json', 100, 'm'),
          blob('packages/ui/package.json', 100, 'n'),
        ],
        blobs: {
          m: JSON.stringify(manifest),
          n: JSON.stringify({ dependencies: { a: '^2.0.0' } }),
        },
      },
    },
    { plugins: [files, fileChanges, dependencies] },
  );
  expect(report.failures).toEqual([]);
  const [page] = report.pages;
  expect(stat(page, 'ファイル')).toBe(3);
  expect(stat(page, '行')).toBeUndefined();
  expect(JSON.stringify(page)).toContain('設定の clone');
  expect(table(page, 'よく変わるファイル')).toEqual([['src/a.ts', 1, 1, 10, null]]);
  expect(stat(page, '直接使うパッケージ')).toBe(2);
  expect(table(page, '版がそろっていないパッケージ')).toEqual([['a', '^1.0.0、^2.0.0']]);
});

test('見本のクローンは、いつ作っても同じ中身になる', async () => {
  const dirs = [await temp(), await temp()];
  await Promise.all(dirs.map((dir) => demoClone(dir, NOW, 10)));
  const [a, b] = await Promise.all(dirs.map((dir) => changesIn(dir)));
  expect(a).toEqual(b);
  expect(a?.landed).toHaveLength(10);
});

test('フォルダは、大きいものだけを中まで分ける。合計は変わらない', () => {
  const all = [
    { path: 'src/a/1.ts', size: 50 },
    { path: 'src/b/1.ts', size: 30 },
    { path: 'src/c.ts', size: 5 },
    { path: 'docs/x/y.md', size: 10 },
    { path: 'README.md', size: 4 },
  ];
  const found = foldersOf(all, ({ size }) => size);
  expect(found.map(({ folder }) => folder)).toEqual(['src/a/', 'src/b/', 'docs/', 'src/', '']);
  expect(found.flatMap((row) => row.files)).toHaveLength(all.length);
});

test('大きさ、言語、推移の時刻', () => {
  expect([0, 999, 1000, 999_960, 1_250_000].map(bytesText)).toEqual([
    '0 バイト',
    '999 バイト',
    '1 KB',
    '1 MB',
    '1.3 MB',
  ]);
  expect(['a/b.tsx', 'Dockerfile', '.gitignore', 'x.d/LICENSE'].map(languageOf)).toEqual([
    'TypeScript',
    'Dockerfile',
    'その他',
    'その他',
  ]);
  const times = moments(NOW - 1000 * DAY, NOW);
  expect(times.length).toBeLessThanOrEqual(25);
  expect(times.at(-1)).toBe(NOW);
});
