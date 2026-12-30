import { afterEach, describe, expect, test } from 'bun:test';

import { AlgorithmTypes, sign } from 'hono/jwt';

import { EVERY, type Settings } from '../src/live/state.ts';
import { openState } from '../src/live/worker.ts';
import { answering, answerOf, open, PUBLIC, restore, row, statusOf } from './liveWorker.ts';
import { must } from './must.ts';

afterEach(restore);

describe('いまの状況', () => {
  test('GitHub を読むのは決まった時刻だけ。何人が見ても増えない', async () => {
    const asked = answering(() => Response.json({ data: { r0: row() } }));
    const { get, tick, calls } = open(PUBLIC);
    const first = await answerOf(await get('/live.json'));
    expect(first.at).toBeNull();
    expect(asked).toHaveLength(0);

    const next = open(PUBLIC);
    await next.tick();
    const before = next.calls();
    const all = await Promise.all(Array.from({ length: 5 }, () => next.get('/live.json')));
    expect(all.every(({ status }) => status === 200)).toBe(true);
    await Promise.all(Array.from({ length: 200 }, () => next.get('/live.json')));
    expect(asked).toHaveLength(1);
    // 読み終えた後に来た 200 人は、手元のものを受け取る
    expect(next.calls() - before).toBeLessThanOrEqual(5);
    await tick();
    expect(calls()).toBe(2);
  });

  test('CI の結果ごとに数える', async () => {
    answering(() => Response.json({ data: { r0: row() } }));
    const { get, tick } = open(PUBLIC);
    await tick();
    const { repos, report } = await answerOf(await get('/live.json'));
    expect(report).toBe(5);
    expect(repos).toEqual([
      {
        repo: 'acme/web',
        now: {
          branch: 'main',
          main: 'passing',
          open: 7,
          seen: 4,
          running: 1,
          failing: 2,
          merged: 2,
          release: { tag: 'v1', at: Date.parse('2026-12-01T00:00:00Z') },
          pulls: null,
        },
      },
    ]);
  });

  test('公開向けでは、題名を GitHub に頼みもせず、鍵も出さない', async () => {
    const asked = answering(() => Response.json({ data: { r0: row() } }));
    const { get, tick } = open(PUBLIC);
    await tick();
    const res = await get('/live.json');
    const text = await res.text();
    expect(text).not.toContain('himitsu');
    expect(must(asked[0]).body).not.toContain('title');
  });

  test('出した後で非公開に変わったリポジトリは、数字を出さない', async () => {
    const access = { r0: row({ isPrivate: true }), r1: row({ isPrivate: undefined }), r2: null };
    answering(() => Response.json({ data: access }));
    const { get, tick } = open({ ...PUBLIC, repos: ['acme/web', 'acme/api', 'acme/docs'] });
    await tick();
    const { repos } = await answerOf(await get('/live.json'));
    expect(repos.map(({ now }) => now)).toEqual([null, null, null]);
  });

  test('内側向けから公開向けに変えて出し直したら、前に読んだ題名は出ない', async () => {
    answering(() => Response.json({ data: { r0: row() } }));
    const inside = open({ ...PUBLIC, audience: 'internal' });
    await inside.tick();
    expect(JSON.stringify([...inside.kept.values()])).toContain('himitsu 1');
    const outside = open(PUBLIC, 'token', inside.kept);
    const res = await outside.get('/live.json');
    expect(await res.text()).not.toContain('himitsu');
  });

  test.each([
    ['GitHub が落ちている', () => new Response('', { status: 502 })],
    ['問い合わせを断られた', () => Response.json({ errors: [{ message: 'だめ' }] })],
  ])('%s ときは、前に読めたものを時刻と一緒に残す', async (_, broken) => {
    const said = console.error;
    console.error = () => undefined;
    try {
      let answer = (): Response => Response.json({ data: { r0: row() } });
      answering(() => answer());
      const { get, tick } = open(PUBLIC);
      await tick();
      answer = broken;
      await tick();
      const { at, failedAt, repos } = await answerOf(await get('/live.json'));
      expect(at).not.toBeNull();
      expect(failedAt).toBeGreaterThanOrEqual(at ?? Infinity);
      expect(repos[0]?.now?.open).toBe(7);
    } finally {
      console.error = said;
    }
  });

  test('鍵が無ければ、GitHub を読みに行かない', async () => {
    const said = console.error;
    console.error = () => undefined;
    try {
      const asked = answering(() => Response.json({}));
      const { get, tick } = open(PUBLIC, '');
      await tick();
      const { at, failedAt } = await answerOf(await get('/live.json'));
      expect([at, failedAt === null]).toEqual([null, false]);
      expect(asked).toHaveLength(0);
    } finally {
      console.error = said;
    }
  });

  test('10 個を超えるリポジトリは、分けて頼む', async () => {
    const asked = answering(() =>
      Response.json({
        data: Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`r${i}`, row()])),
      }),
    );
    const repos = Array.from({ length: 12 }, (_, i) => `acme/r${i}`);
    const { get, tick } = open({ ...PUBLIC, repos });
    await tick();
    const answer = await answerOf(await get('/live.json'));
    expect(answer.repos.map(({ repo }) => repo)).toEqual(repos);
    expect(asked).toHaveLength(2);
  });

  test('次の 1 分が来たら、置いてあるものを読み直す', async () => {
    let now = 1_000_000;
    const { env, calls } = open(PUBLIC);
    const stateOf = openState(() => now);
    await stateOf(env);
    await stateOf(env);
    expect(calls()).toBe(1);
    now += EVERY + 1;
    await stateOf(env);
    expect(calls()).toBe(2);
  });
});

describe('内側向け', () => {
  const access = { team: 'acme', aud: 'aud-1' };
  const inside: Settings = { ...PUBLIC, audience: 'internal', access };
  const made = async (kid: string) => {
    const pair = await crypto.subtle.generateKey(
      {
        name: 'RSASSA-PKCS1-v1_5',
        modulusLength: 2048,
        publicExponent: new Uint8Array([1, 0, 1]),
        hash: 'SHA-256',
      },
      true,
      ['sign', 'verify'],
    );
    const [secret, open1] = await Promise.all([
      crypto.subtle.exportKey('jwk', pair.privateKey),
      crypto.subtle.exportKey('jwk', pair.publicKey),
    ]);
    const shared = { kid, alg: 'RS256' };
    return { secret: { ...secret, ...shared }, open: { ...open1, ...shared } };
  };
  const payload = (part: object = {}) => ({
    iss: 'https://acme.cloudflareaccess.com',
    aud: ['aud-1'],
    exp: Math.floor(Date.now() / 1000) + 60,
    ...part,
  });

  test('Access の設定が無ければ、レポートも状況も見せない', async () => {
    const { get } = open({ ...inside, access: null });
    expect(await statusOf(get('/'))).toBe(403);
    expect(await statusOf(get('/live.json'))).toBe(403);
  });

  test('audience が読めなければ、見せない', async () => {
    const { get } = open({ ...PUBLIC, audience: 'Public' as 'public' });
    expect(await statusOf(get('/'))).toBe(403);
  });

  test('Access が出した札を持つ人にだけ見せる', async () => {
    const [mine, other] = await Promise.all([made('k1'), made('k1')]);
    const asked = answering(() => Response.json({ keys: [mine.open] }));
    const { get } = open(inside);
    const ask = async (part: object = {}, { secret } = mine) => {
      const token = await sign(payload(part), secret, AlgorithmTypes.RS256);
      return statusOf(get('/', { 'cf-access-jwt-assertion': token }));
    };
    expect(await statusOf(get('/'))).toBe(403);
    expect(await statusOf(get('/', { 'cf-access-jwt-assertion': 'x.y.z' }))).toBe(403);
    expect(await ask()).toBe(200);
    expect(await ask({ aud: ['ほか'] })).toBe(403);
    expect(await ask({ iss: 'https://evil.cloudflareaccess.com' })).toBe(403);
    expect(await ask({ exp: 1 })).toBe(403);
    expect(await ask({}, other)).toBe(403);
    // 合わない札が続いても、鍵を読みに行きすぎない
    expect(asked.map(({ url }) => url)).toEqual([
      'https://acme.cloudflareaccess.com/cdn-cgi/access/certs',
    ]);
  });
});
