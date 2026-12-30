import { describe, expect, test } from 'bun:test';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { outagesOf, uptimeOf } from '../src/data/uptime.ts';
import { build, deployStatus, type RepoOptions, uptime } from '../src/index.ts';
import { checkSites, ping, record } from '../src/ping.ts';
import { ago, fakeGitHub, type FakeRepo, NOW } from './fakeGitHub.ts';
import { must } from './must.ts';
import { stat } from './run.ts';
import { temp } from './temp.ts';

const site = { name: '表', url: 'https://example.com/himitsu' };
const rest = async (): Promise<void> => {};

describe('確かめる', () => {
  const answer = (...answers: (Response | Error)[]) => {
    const asked: string[] = [];
    const ask = async (url: string): Promise<Response> => {
      asked.push(url);
      const got = must(answers[asked.length - 1] ?? answers.at(-1));
      if (got instanceof Error) throw got;
      return got.clone();
    };
    return { asked, ask };
  };
  const one = async (over: object, ...answers: (Response | Error)[]) => {
    const { asked, ask } = answer(...answers);
    const [row] = await ping([{ ...site, ...over }], { fetch: ask, rest });
    return { row: must(row), asked };
  };

  test('番号と中身で決める', async () => {
    const ok = await one({}, new Response('ようこそ'));
    expect(ok.row).toMatchObject({ site: '表', ok: true, status: 200, reason: null });
    expect(ok.asked).toHaveLength(1);
    const broken = await one({}, new Response('', { status: 503 }));
    expect(broken.row).toMatchObject({ ok: false, status: 503, reason: 'HTTP 503' });
    const { row } = await one({ contains: 'ようこそ' }, new Response('エラー'));
    expect(row).toMatchObject({ ok: false, reason: '決めた文字が無い' });
    const closed = await one({ status: 401 }, new Response('', { status: 401 }));
    expect(closed.row.ok).toBe(true);
  });

  test('一瞬の途切れは、もう一度確かめて、落ちたにしない', async () => {
    const { row, asked } = await one({}, new Error('ECONNRESET'), new Response('ようこそ'));
    expect(row.ok).toBe(true);
    expect(asked).toHaveLength(2);
  });

  test('つながらない訳は、決まった言葉だけで書く。URL は残さない', async () => {
    const said = await Promise.all(
      [
        new DOMException('The operation timed out.', 'TimeoutError'),
        new Error('getaddrinfo ENOTFOUND example.com'),
        new Error('certificate has expired'),
        new Error('Unable to connect to https://example.com/himitsu'),
      ].map(async (error) => {
        const { row } = await one({}, error);
        expect(JSON.stringify(row)).not.toContain('himitsu');
        return row.reason;
      }),
    );
    expect(said).toEqual(['時間切れ', '名前を引けない', '証明書', 'つながらない']);
  });

  test('ファイルに足していく。フォルダが無ければ作る', async () => {
    const file = join(await temp(), 'data', 'uptime.jsonl');
    const { row } = await one({}, new Response('ようこそ'));
    await record(file, [row]);
    await record(file, [row]);
    const text = await readFile(file, 'utf8');
    const lines = text.trim().split('\n');
    expect(lines).toHaveLength(2);
    expect(uptimeOf(JSON.parse(must(lines[0])) as Record<string, unknown>)).toMatchObject({
      site: '表',
      ok: true,
    });
  });

  test('設定の間違いは、URL を出さずに伝える', () => {
    expect(() => checkSites([{ name: 'x', url: 'ftp://himitsu' }])).toThrow('sites の 1 番目');
    expect(() => checkSites([{ name: 'x', url: 'himitsu' }])).not.toThrow('himitsu');
    expect(() => checkSites([site, site])).toThrow('同じ名前');
  });
});

const row = (hours: number, ok: boolean, name = '表', more: object = {}) => ({
  site: name,
  at: ago(hours),
  ok,
  ms: 100,
  ...more,
});
async function show(rows: object[], over: Partial<RepoOptions> = {}) {
  const file = join(await temp(), 'uptime.jsonl');
  await writeFile(file, rows.map((one) => JSON.stringify(one)).join('\n'));
  const { api } = fakeGitHub({ 'acme/web': { pulls: [{ title: '足す', opened: 60, merged: 1 }] } });
  const report = await build(
    { repos: [{ repo: 'acme/web', files: { uptime: file }, ...over }], plugins: [uptime] },
    { api, now: NOW, cache: await temp() },
  );
  expect(report.failures).toEqual([]);
  const page = must(report.pages[0]);
  const table = (title: string) => {
    const found = page.sections[0]?.panels.find(
      (p) => p.type === 'table' && p.title.includes(title),
    );
    return found?.type === 'table' ? found.rows : undefined;
  };
  return { page, table };
}

describe('サイトの稼働の節', () => {
  test('落ちていた区間は、落ちた回から次に通った回まで', () => {
    const at = (time: number, ok: boolean) =>
      must(uptimeOf({ site: 'x', at: new Date(time).toISOString(), ok }));
    expect(outagesOf([at(1, true), at(2, false), at(3, false), at(4, true), at(5, false)])).toEqual(
      [
        { site: 'x', from: 2, to: 4 },
        { site: 'x', from: 5, to: null },
      ],
    );
  });

  test('割合、いま落ちているもの、落ちていた所が出る', async () => {
    const { page, table } = await show([
      row(5, true),
      row(4, false),
      row(3, false),
      row(2, true),
      row(1, true),
      row(5, true, '裏'),
      row(3, true, '裏'),
      row(1, false, '裏', { reason: 'HTTP 503' }),
    ]);
    expect(stat(page, 'いまのサイト')).toBe('1 個が落ちている');
    expect(stat(page, '確かめて、動いていた割合')).toBe(62.5);
    expect(table('サイトごと')?.map(([name, now]) => [name, now])).toEqual([
      ['表', '動いている'],
      ['裏', '落ちている（HTTP 503）'],
    ]);
    expect(table('落ちていた所')).toEqual([
      ['裏', '06/09 23時', '1時間', '続いている'],
      ['表', '06/09 20時', '2時間', '06/09 22時'],
    ]);
    expect(page.findings.map(({ text }) => text)).toEqual(['「裏」が、1時間前から落ちている']);
  });

  test('記録が途切れていれば、動いていると言わない', async () => {
    const { page, table } = await show([row(30, true), row(29, true)]);
    expect(stat(page, 'いまのサイト')).toBe('分からない');
    expect(table('サイトごと')?.[0]?.[1]).toBe('分からない（記録が途切れている）');
    expect(page.findings[0]?.text).toContain('途切れていて');
  });

  test('1 回でも落ちていれば、100% に丸めない', async () => {
    const { page } = await show(
      Array.from({ length: 6000 }, (_, i) => row(0.01 + i / 300, i !== 500)),
    );
    expect(stat(page, '確かめて、動いていた割合')).toBe(99.98);
  });

  test('設定に書いていなければ、節を出さない', async () => {
    const { page } = await show([], { files: {} });
    expect(page.sections).toEqual([]);
  });
});

describe('デプロイのいま', () => {
  const read = async (
    places: { environment: string; states: string[] }[],
    more: Partial<FakeRepo> = {},
  ) => {
    const { api, calls } = fakeGitHub({
      'acme/web': {
        pulls: [{ title: '足す', opened: 60, merged: 1 }],
        more: {
          deployments: places.flatMap(({ environment, states }, p) =>
            states.map((_, i) => ({
              id: p * 10 + i + 1,
              environment,
              sha: `${i}234567890`,
              created_at: ago(i + 1),
            })),
          ),
          ...Object.fromEntries(
            places.flatMap(({ states }, p) =>
              states.map((state, i) => [
                `deployments/${p * 10 + i + 1}/statuses`,
                [{ id: 1, state, created_at: ago(i + 1) }],
              ]),
            ),
          ),
        },
        ...more,
      },
    });
    const report = await build(
      { repos: ['acme/web'], plugins: [deployStatus] },
      { api, now: NOW, cache: await temp() },
    );
    expect(report.failures).toEqual([]);
    return { page: must(report.pages[0]), calls };
  };

  test('最後の結果と、いま出ているコミット。出している途中なら、その前の結果を見る', async () => {
    const { page, calls } = await read([
      { environment: '本番', states: ['failure', 'success', 'success', 'success'] },
      { environment: '試し', states: ['in_progress', 'success'] },
    ]);
    const table = page.sections[0]?.panels.find(({ type }) => type === 'table');
    expect(table).toMatchObject({
      rows: [
        ['本番', '落ちた', '06/09 23時', '06/09 22時', '1234567'],
        ['試し', '出せた', '06/09 23時', '06/09 22時', '1234567'],
      ],
    });
    expect(page.findings.map(({ text }) => text)).toEqual(['環境「本番」の最後のデプロイが落ちた']);
    // 環境ごとに 3 回まで
    expect(calls.filter((path) => path.includes('/statuses'))).toHaveLength(5);
  });

  test('デプロイを使っていなければ、出さない', async () => {
    const { page } = await read([]);
    expect(page.sections).toEqual([]);
  });
});
