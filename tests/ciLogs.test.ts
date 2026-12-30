import { describe, expect, test } from 'bun:test';

import { gistOf, HIDDEN, mask } from '../src/data/logs.ts';
import { ApiError } from '../src/github/client.ts';
import { build, ciLogs, standard } from '../src/index.ts';
import { causeOf, sameAs } from '../src/plugins/ciLogs.ts';
import { write } from '../src/write.ts';
import { fakeGitHub, type FakePull, NOW } from './fakeGitHub.ts';
import { must } from './must.ts';
import { contents } from './run.ts';
import { temp } from './temp.ts';

const T = '2026-06-10T00:00:00.0000000Z ';
const log = (...lines: string[]): string => lines.map((line) => `${T}${line}`).join('\r\n');
/** 鍵の検査に当たらないように、つないで作る */
const fake = (head: string, length = 36): string => head + 'a1B2'.repeat(length / 4);

describe('伏せる', () => {
  test('鍵、個人の情報、内側の場所が残らない', () => {
    const secrets: [line: string, secret: string][] = [
      [`token ${fake('ghp_')}`, fake('ghp_')],
      [`using ${fake('github_pat_')}`, fake('github_pat_')],
      [`key ${fake('AKIA', 16)}`, fake('AKIA', 16)],
      [`Authorization: Bearer abc.def`, 'abc.def'],
      ['Cookie: a=1; b=himitsu', 'himitsu'],
      ['DB_PASSWORD=himitsu', 'himitsu'],
      ['"apiKey": "hi mitsu"', 'mitsu'],
      ['client_secret: himitsu', 'himitsu'],
      ['run --token himitsu', 'himitsu'],
      ['postgres://me:himitsu@db.example.com/x', 'himitsu'],
      ['GET https://example.com/a?sig=himitsu failed', 'himitsu'],
      ['mail to taro.yamada@example.com', 'yamada'],
      ['at /home/taro/work/a.ts', 'taro'],
      [String.raw`at C:\Users\taro\a.ts`, 'taro'],
      ['connect 10.20.30.40:5432', '10.20.30.40'],
      ['connect fe80:0:0:0:1:2:3:4', 'fe80'],
      [`hash ${'deadbeef01'.repeat(4)}`, 'deadbeef'],
      ['-----BEGIN RSA PRIVATE KEY----- MIIhimitsu', 'himitsu'],
      ['postgres://me:hi@mi/tsu@db.example.com/x', 'tsu'],
      ['DB_PASS=himitsu', 'himitsu'],
      ['MYSQL_PWD=himitsu', 'himitsu'],
      ['password: hi mitsu', 'mitsu'],
      [String.raw`{\"password\": \"himitsu\"}`, 'himitsu'],
      ['invalid token "himitsu"', 'himitsu'],
      ['AccountKey=himitsu;EndpointSuffix=core', 'himitsu'],
      [['curl', '-u', 'admin:himitsu'].join(' '), 'himitsu'],
      ['Bearer: himitsu', 'himitsu'],
      ['POST https://hooks.slack.com/services/T0/B0/himitsu', 'himitsu'],
      ['POST https://discord.com/api/webhooks/1/himitsu', 'himitsu'],
      ['login dckr_pat_himitsu', 'himitsu'],
      ['login SG.himitsu.himitsu', 'himitsu'],
      ['Author: Taro Yamada <taro@example.com>', 'Yamada'],
      ['connect 2001:db8::1', 'db8'],
    ];
    const left = secrets.filter(([line, secret]) => mask(line).includes(secret));
    expect(left).toEqual([]);
    expect(secrets.filter(([line]) => !mask(line).includes(HIDDEN))).toEqual([]);
  });

  test('訳を読むのに要る所は残す', () => {
    const lines = [
      'error TS2322: Type string is not assignable to type number.',
      'at /home/runner/work/web/web/src/a.ts:12:3',
      '(fail) 一覧 > 並べる [1.2ms]',
      'getaddrinfo ENOTFOUND registry.npmjs.org',
      'error[E0433]: failed to resolve: use of undeclared crate `std::fs::a1`',
      'SyntaxError: Unexpected token } in JSON at position 3',
      'npm error 404 https://registry.npmjs.org/@acme/web',
      'bypass: 3 tests failed',
    ];
    expect(lines.map(mask)).toEqual(lines);
  });
});

describe('拾う', () => {
  test('落ちた手順の中だけを見る。環境変数の並び、色の印、後片付けは入らない', () => {
    const got = gistOf(
      log(
        '##[group]Run bun install',
        '##[endgroup]',
        'error: 前の手順の、続けてよい失敗',
        '##[group]Run bun test',
        'env:',
        '  SOME_ERROR: himitsu',
        '##[endgroup]',
        '(pass) 通った Error: のテスト',
        '\u001B[31m(fail)\u001B[0m 落ちた',
        'error: expect(received).toBe(expected)',
        '##[error]Process completed with exit code 1.',
        'Post job cleanup.',
        'fatal: 後片付け',
      ),
    );
    expect(got).toEqual(['(fail) 落ちた', 'error: expect(received).toBe(expected)']);
  });

  test('それらしい行が無ければ、落ちる前の最後の行', () => {
    expect(gistOf(log('a', 'b', 'c', 'd', '##[error]Process completed with exit code 2.'))).toEqual(
      ['b', 'c', 'd'],
    );
    expect(gistOf('')).toEqual([]);
  });

  test('長い行は、伏せてから切る', () => {
    const [line = ''] = gistOf(`error: ${'あ'.repeat(185)} ${fake('ghp_')}`);
    expect(line).not.toContain('ghp_');
    expect(line.length).toBeLessThanOrEqual(200);
  });
});

describe('分ける', () => {
  const cause = (line: string, step = 'Run x') =>
    causeOf({ lines: [line], step, job: 'check', timedOut: false });

  test('行で決め、決まらなければ手順の名前で決める', () => {
    expect(
      [
        '(fail) 足す',
        'error TS2322: x',
        'npm error code ERESOLVE',
        'getaddrinfo ENOTFOUND example.com',
        'ENOSPC: no space left on device',
        'Resource not accessible by integration',
        'なにか',
      ].map((line) => cause(line)),
    ).toEqual(['test', 'types', 'deps', 'network', 'memory', 'access', 'other']);
    expect(cause('なにか', 'Run bun run lint')).toBe('format');
    // テストの中の時間切れは、テスト
    expect(cause('✘ a.spec.ts\nTest timeout of 30000ms exceeded.')).toBe('test');
    expect(causeOf({ lines: null, step: null, job: 'e2e', timedOut: true })).toBe('timeout');
  });

  test('時間や番号だけが違う行は、同じ', () => {
    expect(sameAs('✘ 12 a (1.2s)')).toBe(sameAs('✘ 7 a (30s)'));
    expect(sameAs('✘ a')).not.toBe(sameAs('✘ b'));
  });
});

const pull = (branch: string, opened: number): FakePull => ({
  title: '✨ 足す',
  opened,
  merged: opened - 1,
  branch,
  tries: [{ commit: 0, conclusion: 'failure', step: 'Run bun test' }],
});
const make = async (
  audience: 'public' | 'internal',
  download: (path: string) => Promise<Uint8Array>,
  config: object = {},
) => {
  const { api, calls } = fakeGitHub({ 'acme/web': { pulls: [pull('a', 9), pull('b', 5)] } });
  const report = await build(
    { repos: ['acme/web'], audience, plugins: standard(), ...config },
    { api, now: NOW, cache: await temp(), download },
  );
  return { report, calls };
};
const text = async () =>
  Buffer.from(log('(fail) 秘密の試験', '##[error]Process completed with exit code 1.'));

describe('節', () => {
  test('内側向けには、訳とログの行が出る', async () => {
    const { report } = await make('internal', text);
    expect(report.failures).toEqual([]);
    const section = must(report.pages[0]?.sections.find(({ plugin }) => plugin === 'ci-logs'));
    expect(section.panels[0]).toMatchObject({ value: 'テストが落ちた' });
    expect(section.panels.at(-1)).toMatchObject({
      rows: [
        ['CI / 試験 / Run bun test', 'テストが落ちた', '(fail) 秘密の試験', 'work', '06/09 19時'],
        ['CI / 試験 / Run bun test', 'テストが落ちた', '(fail) 秘密の試験', 'work', '06/09 15時'],
      ],
    });
  });

  test('公開向けには出さず、ログも読まない。publish に書くと止まる', async () => {
    const read: string[] = [];
    const { report } = await make('public', async (path) => {
      read.push(path);
      return text();
    });
    const out = await temp();
    await write(report, out);
    expect(await contents(out)).not.toContain('秘密の試験');
    expect(read).toEqual([]);
    expect(report.dropped).toEqual([]);
    await expect(make('public', text, { publish: ['ci-logs'] })).rejects.toThrow(
      '公開のレポートには出せない',
    );
  });

  test('消えたログは、手順の名前だけで分け、読めなかった数を書く', async () => {
    const { report } = await make(
      'internal',
      async (path) => {
        throw new ApiError(410, path);
      },
      { plugins: [ciLogs] },
    );
    expect(report.failures).toEqual([]);
    const page = must(report.pages[0]);
    expect(page.sections[0]?.panels[0]).toMatchObject({ value: 'テストが落ちた' });
    expect(page.notes.join('\n')).toContain('ログ 2 個は、消えているか');
  });
});
