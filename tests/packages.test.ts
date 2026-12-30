import { describe, expect, test } from 'bun:test';

import { type Ask, AskError } from '../src/data/ask.ts';
import { advisoriesOf, type Installed, latestOf } from '../src/data/packages.ts';
import { compareVersions, gapOf } from '../src/data/versions.ts';
import { advisories, build, type Config, outdated, type Page } from '../src/index.ts';
import { list, rec } from '../src/json.ts';
import { pinnedIn } from '../src/plugins/locks.ts';
import { write } from '../src/write.ts';
import { fakeGitHub, NOW } from './fakeGitHub.ts';
import { contents, stat } from './run.ts';
import { temp } from './temp.ts';

const npm = (name: string, version = '1.0.0'): Installed => ({ tool: 'npm', name, version });
type Call = { url: string; body: object | undefined };

/** 名前ごとの弱点の番号と、番号ごとの記録を返す。決めていない所は 404 */
function fakeAsk(vulns: Record<string, string[]>, pages: Record<string, object> = {}) {
  const calls: Call[] = [];
  const ask: Ask = (url, body) => {
    calls.push({ url, body });
    if (body !== undefined)
      return Promise.resolve(
        JSON.stringify({
          results: list(rec(body)['queries']).map((query) => ({
            vulns: (vulns[String(rec(query['package'])['name'])] ?? []).map((id) => ({
              id,
              modified: '1',
            })),
          })),
        }),
      );
    const found = Object.entries(pages).find(([end]) => url.endsWith(end))?.[1];
    return found === undefined
      ? Promise.reject(new AskError(404))
      : Promise.resolve(JSON.stringify(found));
  };
  return { ask, calls };
}
const down: Ask = () => Promise.reject(new AskError(503));
const flaw = (name: string, fixes: string[], more: object = {}): object => ({
  summary: `${name} の弱点`,
  database_specific: { severity: 'HIGH' },
  affected: [
    {
      package: { ecosystem: 'npm', name },
      ranges: fixes.map((fixed) => ({ type: 'SEMVER', events: [{ introduced: '0' }, { fixed }] })),
    },
  ],
  ...more,
});

test('版は数字として比べ、0.x は 2 つ目の数字を大きい違いとみなす', () => {
  expect(compareVersions('1.10.0', '1.9.0')).toBeGreaterThan(0);
  expect(compareVersions('1.0.0', '1.0.0-rc.1')).toBeGreaterThan(0);
  expect(gapOf('1.2.0', '2.0.0')).toBe('大きい版');
  expect(gapOf('1.2.0', '1.3.0')).toBe('小さい版');
  expect(gapOf('0.2.0', '0.3.0')).toBe('大きい版');
  expect(gapOf('2.0.0', '1.9.0')).toBeNull();
  expect(gapOf('1.0.0', '1.0.0')).toBeNull();
});

test('ロックファイルから、入る版を読む', () => {
  const names = (path: string, text: string): string[] =>
    pinnedIn(path, text).map(({ tool, name, version }) => `${tool} ${name} ${version}`);
  const lock = {
    packages: {
      '': { version: '9.9.9' },
      'node_modules/a': { version: '1.0.0' },
      'node_modules/a/node_modules/@b/c': { version: '2.0.0' },
      'node_modules/other': { name: 'real', version: '3.0.0' },
    },
  };
  expect(names('package-lock.json', JSON.stringify(lock))).toEqual([
    'npm a 1.0.0',
    'npm @b/c 2.0.0',
    'npm real 3.0.0',
  ]);
  expect(names('bun.lock', '    "@b/c": ["@b/c@2.0.0", "", {}, ""],')).toEqual(['npm @b/c 2.0.0']);
  expect(names('yarn.lock', '# v1\n\n"@b/c@^2", "@b/c@^2.0":\n  version "2.0.0"\n')).toEqual([
    'npm @b/c 2.0.0',
  ]);
  expect(names('pnpm-lock.yaml', "packages:\n\n  '@b/c@2.0.0':\n    x: {}\n")).toEqual([
    'npm @b/c 2.0.0',
  ]);
  // go.sum の古い版や、置き換えの行を、入る版とみなさない
  expect(names('go.sum', 'a.com/x v0.9.0 h1:x=\n')).toEqual([]);
  expect(
    names(
      'go.mod',
      'module x\n\nrequire a.com/x v1.0.0\n\nrequire (\n\ta.com/y v1.2.0 // indirect\n)\n\nreplace (\n\ta.com/z v1.0.0 => a.com/w v1.1.0\n)\n',
    ),
  ).toEqual(['Go a.com/x 1.0.0', 'Go a.com/y 1.2.0']);
  expect(names('requirements.txt', 'Flask==3.0.1\nrich>=1\n')).toEqual(['Python flask 3.0.1']);
});

test('置き場ごとに、最新の版と、使わないように言われている版を読む。落ちたら null', async () => {
  const pages: Record<string, string> = {
    'https://registry.npmjs.org/-/package/@b%2Fc/dist-tags': '{"latest":"2.0.0"}',
    'https://registry.npmjs.org/@b%2Fc/1.0.0': '{"deprecated":"もう使わない"}',
    'https://index.crates.io/se/rd/serde': [
      '{"vers":"1.0.0","yanked":true}',
      '{"vers":"1.10.0","yanked":false}',
      '{"vers":"1.9.0","yanked":false}',
      '{"vers":"2.0.0-rc.1","yanked":false}',
      '{"vers":"3.0.0","yanked":true}',
    ].join('\n'),
    'https://proxy.golang.org/a.com/!big/@latest': '{"Version":"v1.4.0"}',
    'https://pypi.org/pypi/flask/json':
      '{"info":{"version":"3.1.0"},"releases":{"1.0.0":[{"yanked":true}]}}',
  };
  const ask: Ask = (url) => {
    const text = pages[url];
    return text === undefined
      ? Promise.reject(new AskError(url.includes('busy') ? 503 : 404))
      : Promise.resolve(text);
  };
  const got = await latestOf(ask, [
    npm('@b/c'),
    { tool: 'Cargo', name: 'serde', version: '1.0.0' },
    { tool: 'Go', name: 'a.com/Big', version: '1.0.0' },
    { tool: 'Python', name: 'flask', version: '1.0.0' },
    npm('own'),
    npm('busy'),
  ]);
  expect(got).toEqual([
    { latest: '2.0.0', stopped: true },
    { latest: '1.10.0', stopped: true },
    { latest: '1.4.0', stopped: false },
    { latest: '3.1.0', stopped: true },
    { latest: null, stopped: false },
    null,
  ]);
});

describe('弱点を聞く', () => {
  test('別の番号の同じ弱点は 1 つにし、取り下げは除き、いまの版より新しい直った版を出す', async () => {
    const { ask } = fakeAsk(
      { a: ['CVE-1', 'GHSA-1', 'GHSA-gone'], bad: ['MAL-1'] },
      {
        'CVE-1': flaw('a', ['1.2.0']),
        'GHSA-1': flaw('a', ['0.9.1', '3.0.0', '1.2.0'], { aliases: ['CVE-1'] }),
        'GHSA-gone': flaw('a', ['1.1.0'], { withdrawn: '2026-01-01T00:00:00Z' }),
        'MAL-1': { summary: '悪いもの' },
      },
    );
    const { found, unread } = await advisoriesOf(
      ask,
      [npm('a'), npm('b'), npm('bad')],
      await temp(),
    );
    expect(unread).toBe(0);
    expect(found.map(({ id, level, fixed }) => [id, level, fixed])).toEqual([
      ['MAL-1', '重大', null],
      ['GHSA-1', '高', '1.2.0'],
    ]);
  });

  test('続きのページも読む', async () => {
    const ask: Ask = (_url, body) => {
      if (body === undefined) return Promise.resolve(JSON.stringify(flaw('a', [])));
      const [query] = list(rec(body)['queries']);
      const next = query?.['page_token'] === 'more';
      const id = next ? 'GHSA-2' : 'GHSA-1';
      const row = { vulns: [{ id, modified: '1' }], ...(next ? {} : { next_page_token: 'more' }) };
      return Promise.resolve(JSON.stringify({ results: [row] }));
    };
    const { found } = await advisoriesOf(ask, [npm('a')], await temp());
    expect(found.map(({ id }) => id)).toEqual(['GHSA-1', 'GHSA-2']);
  });

  test('答えが無いか、数が合わなければ、弱点なしではなく、確かめられなかった数にする', async () => {
    const short: Ask = () => Promise.resolve('{"results":[{}]}');
    const all = [npm('a'), npm('b')];
    expect(await advisoriesOf(down, all, await temp())).toEqual({ found: [], unread: 2 });
    expect(await advisoriesOf(short, all, await temp())).toEqual({ found: [], unread: 2 });
  });

  test('中身を読めなくても、見つかったことは残す', async () => {
    const { ask } = fakeAsk({ a: ['GHSA-1'] });
    const { found } = await advisoriesOf(ask, [npm('a')], await temp());
    expect(found.map(({ id, level, summary }) => [id, level, summary])).toEqual([
      ['GHSA-1', '不明', '中身を読めなかった'],
    ]);
  });
});

const LOCK =
  '{\n  "packages": {\n    "a": ["a@1.0.0", "", {}, ""],\n    "deep": ["deep@1.0.0", "", {}, ""],\n  }\n}';
const files = {
  tree: [
    { path: 'package.json', type: 'blob', sha: 'm', size: 9 },
    { path: 'bun.lock', type: 'blob', sha: 'l', size: 9 },
  ],
  blobs: { m: '{"dependencies":{"a":"^1.0.0"}}', l: LOCK },
};
async function report(ask: Ask, more: Partial<Config> = {}, closed = false) {
  const { api } = fakeGitHub({ 'o/r': { pulls: [], ...files, private: closed } });
  return build(
    { repos: ['o/r'], plugins: [outdated, advisories], audience: 'internal', ...more },
    { api, ask, now: NOW, cache: await temp() },
  );
}
const texts = (page: Page | undefined): string => JSON.stringify(page?.sections);

describe('レポートに出す', () => {
  const FOUND = '弱点が見つかったパッケージ';
  const known = () =>
    fakeAsk(
      { deep: ['GHSA-1'] },
      { 'GHSA-1': flaw('deep', ['1.0.1']), 'dist-tags': { latest: '2.0.0' }, '1.0.0': {} },
    );

  test('公開リポジトリでは調べる。送るのは、パッケージの名前と版だけ', async () => {
    const { ask, calls } = known();
    const { pages } = await report(ask);
    const [page] = pages;
    expect(stat(page, FOUND)).toBe(1);
    expect(stat(page, '大きい版が出ているパッケージ')).toBe(1);
    expect(texts(page)).toContain('間接');
    expect(calls.flatMap(({ body }) => (body === undefined ? [] : [body]))).toEqual([
      {
        queries: ['a', 'deep'].map((name) => ({
          package: { name, ecosystem: 'npm' },
          version: '1.0.0',
        })),
      },
    ]);
    expect(JSON.stringify(calls)).not.toContain('o/r');
  });

  test('非公開リポジトリでは、選ぶまで何も送らない', async () => {
    const { ask, calls } = known();
    const { pages } = await report(ask, {}, true);
    const [page] = pages;
    expect(calls).toEqual([]);
    expect(texts(page)).toContain('調べていない');
    expect(stat(page, FOUND)).toBeUndefined();
    const chosen = await report(ask, { repos: [{ repo: 'o/r', checkPackages: true }] }, true);
    expect(stat(chosen.pages[0], FOUND)).toBe(1);
  });

  test('公開リポジトリでも、false と書けば何も送らない', async () => {
    const { ask, calls } = known();
    await report(ask, { repos: [{ repo: 'o/r', checkPackages: false }] });
    expect(calls).toEqual([]);
  });

  test('聞けなければ、0 ではなく「確かめられなかった」と出す', async () => {
    const { pages } = await report(down);
    const [page] = pages;
    expect(stat(page, FOUND)).toBe('確かめられなかった');
    expect(stat(page, '新しい版があるパッケージ')).toBe('確かめられなかった');
  });

  test('公開のレポートには弱点を出さず、弱点の一覧に聞きもしない', async () => {
    const { ask, calls } = known();
    const made = await report(ask, { audience: 'public' });
    expect(calls.some(({ url }) => url.includes('osv'))).toBe(false);
    const out = await temp();
    await write(made, out);
    const all = await contents(out);
    expect(all).toContain('古いパッケージ');
    expect(all).not.toContain('GHSA-1');
    expect(all).not.toContain('弱点');
  });
});
