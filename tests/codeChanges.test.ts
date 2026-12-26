import { describe, expect, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

import { build, codeChanges } from '../src/index.ts';
import { totals } from '../src/plugins/codeChanges.ts';
import { walk } from '../src/plugins/history.ts';
import { defaultCategories } from '../src/rules.ts';
import { fakeGitHub, NOW } from './fakeGitHub.ts';
import { temp } from './temp.ts';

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

test('履歴が途中までのクローンでは、書き直された行を数えず、そう書く', async () => {
  const dir = await temp();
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
