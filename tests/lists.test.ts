import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';

import { type Listing, openLists } from '../src/data/lists.ts';
import { type Api, RateLimitError, readAnswer } from '../src/github/client.ts';
import { num, str, time } from '../src/json.ts';
import { must } from './must.ts';

const made: string[] = [];
afterAll(() => Promise.all(made.map((dir) => rm(dir, { recursive: true }))));
const temp = async (): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), 'sodatsu-lists-'));
  made.push(dir);
  return dir;
};

type Row = { id: number; state: string; created_at: string; updated_at: string };
const iso = (at: number): string => new Date(at).toISOString();
/** 毎回同じ並びの、でたらめな数 */
const random = (seed: number) => {
  let last = seed;
  return (): number => {
    last = (last * 1_103_515_245 + 12_345) % 2_147_483_648;
    return last / 2_147_483_648;
  };
};

/** 新しい順の一覧を、ページの番号で返す。読まれるたびに before が呼ばれ、行を足したり、断ったりできる */
function server(count: number, before: (calls: number, add: () => void) => void = () => {}) {
  const old = Date.now() - 30 * 24 * 3_600_000;
  const rows: Row[] = Array.from({ length: count }, (_, i) => ({
    id: count - i,
    state: 'open',
    created_at: iso(old + (count - i) * 1000),
    updated_at: iso(old + (count - i) * 1000),
  }));
  const add = (): void => {
    rows.unshift({
      id: rows.length + 1,
      state: 'open',
      created_at: iso(Date.now()),
      updated_at: iso(Date.now()),
    });
  };
  const calls: string[] = [];
  let [busy, most, served] = [0, 0, 0];
  const api: Api = async (path) => {
    calls.push(path);
    busy += 1;
    most = Math.max(most, busy);
    try {
      // 答えの順番を、呼んだ順番と変える
      await setTimeout((calls.length * 7) % 5);
      before(calls.length, add);
      served += 1;
      const query = new URLSearchParams(path.split('?')[1]);
      const [size, page] = [Number(query.get('per_page')), Number(query.get('page'))];
      const sorted =
        query.get('sort') === 'updated'
          ? rows.toSorted((a, b) => b.updated_at.localeCompare(a.updated_at))
          : rows;
      const last = Math.max(1, Math.ceil(rows.length / size));
      const link =
        page >= last
          ? null
          : `<https://x/y?per_page=${size}&page=${page + 1}>; rel="next", <https://x/y?per_page=${size}&page=${last}>; rel="last"`;
      const body = JSON.stringify(sorted.slice((page - 1) * size, page * size));
      return readAnswer(path, {
        status: 200,
        header: (name) => (name === 'link' ? link : null),
        body,
      });
    } finally {
      busy -= 1;
    }
  };
  return { api, rows, calls, add, most: () => most, served: () => served };
}

const listing: Listing<{ id: number; state: string; at: number | null }> = {
  id: 'id',
  at: 'created_at',
  shape: (row) => ({ id: num(row, 'id'), state: str(row, 'state'), at: time(row, 'created_at') }),
  changed: () => ({ path: 'things?sort=updated&direction=desc', at: 'updated_at' }),
};
const open = (api: Api, cache: string, over: object = {}) =>
  openLists(api, { base: 'repos/a/b', since: null, maxRows: 100_000, cache, ...over });
const ids = (rows: readonly { id: number }[]): number[] => rows.map(({ id }) => id);
/** でたらめな数の種。1 から count まで */
const seeds = (count: number): number[] => upTo(count).toReversed();
const upTo = (count: number): number[] => Array.from({ length: count }, (_, i) => count - i);

describe('長い一覧', () => {
  test('同時に読んでも、全部の行が、新しい順に 1 回ずつ出る。短い一覧は 1 ページずつ', async () => {
    const long = server(3050);
    const all = await open(long.api, await temp()).pages('things', listing);
    expect(ids(all.rows)).toEqual(upTo(3050));
    expect(long.most()).toBeGreaterThan(4);
    expect(long.calls.length).toBeLessThan(31 + 8);
    const short = server(350);
    const few = await open(short.api, await temp()).pages('things', listing);
    expect(ids(few.rows)).toEqual(upTo(350));
    expect([short.most(), short.calls.length]).toEqual([1, 4]);
  });

  test.each(seeds(12))(
    '読んでいる間に増え続けても、初めからあった行は 1 つも抜けない（%i）',
    async (seed) => {
      const next = random(seed);
      const { api } = server(2500, (_, add) => {
        if (next() < 0.3) add();
      });
      const { rows } = await open(api, await temp()).pages('things', listing);
      const got = new Set(ids(rows));
      expect(upTo(2500).filter((id) => !got.has(id))).toEqual([]);
    },
  );

  test('上限と since では、要らないページをほとんど読まない', async () => {
    const { api, calls } = server(5000);
    const got = await open(api, await temp(), { maxRows: 750 }).pages('things', listing);
    expect([ids(got.rows), got.cut]).toEqual([upTo(5000).slice(0, 750), true]);
    expect(calls.length).toBeLessThan(12);
    const recent = server(5000);
    const since = Date.parse(recent.rows[449]?.created_at ?? '');
    const cut = await open(recent.api, await temp(), { since }).pages('things', listing);
    expect([ids(cut.rows), cut.cut]).toEqual([upTo(5000).slice(0, 450), false]);
    expect(recent.calls.length).toBeLessThan(12);
  });
});

describe('止まった後の続き', () => {
  test.each(seeds(8))(
    'どこで何度止まっても、最後には全部そろい、間に変わったことも入る。初めから読み直さない（%i）',
    async (seed) => {
      const [next, cache] = [random(seed), await temp()];
      let left = 0;
      const from = server(4000, (_, add) => {
        if (left <= 0) throw new RateLimitError(403, '', 0);
        left -= 1;
        if (next() < 0.1) add();
      });
      /** 読み終えるまでやり直す。返すのは、読めた行と、読んだ回数 */
      const readAll = async (
        tries = 1,
      ): Promise<{ rows: readonly { id: number; state: string }[]; tries: number }> => {
        left = 12 + Math.floor(next() * 10);
        try {
          const { rows } = await open(from.api, cache).kept('things', listing);
          return { rows, tries };
        } catch (error) {
          if (!(error instanceof RateLimitError) || tries === 30) throw error;
          // 止まっている間に、増えて、古いものが閉じる
          from.add();
          const old = must(from.rows[Math.floor(next() * from.rows.length)]);
          Object.assign(old, { state: 'closed', updated_at: iso(Date.now()) });
          return readAll(tries + 1);
        }
      };
      const { rows, tries } = await readAll();
      const states = new Map(rows.map(({ id, state }) => [id, state]));
      expect(tries).toBeGreaterThan(2);
      expect(rows.length).toBe(states.size);
      const wrong = from.rows.filter(({ id, state }) => id <= 4000 && states.get(id) !== state);
      expect(wrong).toEqual([]);
      // 止まるたびに無駄になるのは、同時に読んでいたページと、変わったものを読む分だけ
      expect(from.served()).toBeLessThan(41 + tries * 14);
    },
  );

  test('読み終えた一覧は、ほかが止まった次の回に、増えた分だけ読む。finish で消える', async () => {
    const cache = await temp();
    const from = server(3000);
    await open(from.api, cache).kept('things', listing);
    from.add();
    from.calls.length = 0;
    const lists = open(from.api, cache);
    const kept = await lists.kept('things', listing);
    expect(ids(kept.rows)).toEqual(upTo(3001));
    expect(from.calls).toHaveLength(1);
    expect(await readdir(cache)).toHaveLength(1);
    await lists.finish();
    expect(await readdir(cache)).toEqual([]);
  });

  test('上限や since が違えば、続きに使わない', async () => {
    const cache = await temp();
    const from = server(1000);
    await open(from.api, cache, { maxRows: 300 }).kept('things', { ...listing });
    const got = await open(from.api, cache).kept('things', listing);
    expect([got.rows.length, got.cut]).toEqual([1000, false]);
  });
});
