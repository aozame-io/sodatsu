/**
 * GitHub の一覧を最後まで読む。
 * 何万件もあるものは、いくつかのページを同時に読む。途中で止まったら、次はそこから続ける。
 */
import { rm } from 'node:fs/promises';
import { join } from 'node:path';

import { type Api, ApiError, lastOf, nextOf, pool } from '../github/client.ts';
import { type Json, list, num, rec, time } from '../json.ts';
import { recall, save } from './cache.ts';

const PAGE = 100;
/** コメントなどの一覧で、GitHub が返す最後のページ。続きがあっても、無いように答える */
const DEEPEST = 300;
/** 同時に読むページの数。初めから多くすると、すぐ終わる一覧で、要らないページまで読む */
const [FEW, MANY] = [2, 8];
/** これより短い一覧は、1 ページずつ読む。同時に読むと、ずれを確かめる 1 回のほうが高くつく */
const LONG = 5;
/** 残した一覧を、続きに使ってよい長さ。これより古ければ、初めから読む */
const FRESH = 24 * 3_600_000;
/** 手元と GitHub の時計のずれとして見込む長さ */
const SKEW = 5 * 60_000;

/** 一覧の読み方 */
export type Listing<T> = {
  /** 行を見分ける名前 */
  id: string;
  shape: (row: Json) => T;
  /** ワークフローの実行のように、配列が包まれているとき */
  key?: string;
  /** 新しい順に並んでいるもの。since より古くなったら、そこで止める */
  at?: string;
  max?: number;
  /** 上限で切れたと書くときの、何が切れたか（`会話は、`） */
  what?: string;
  /**
   * 書くと、止まったところまでを残し、次はそこから続ける。返すのは、残した後に増えたか変わったものの読み方。
   * path は at の新しい順に並ぶもの。残した時刻か from の、早いほうまで読む
   */
  changed?: (had: readonly T[]) => { path: string; at: string; from?: number };
};
export type Listed<T> = { rows: T[]; cut: boolean; total: number };

/** どこまで読んだか。next が null なら、最後まで読んだ */
type State<T> = { rows: Map<unknown, T>; cut: boolean; total: number; next: string | null };
type Saved<T> = {
  startedAt: number;
  rows: [unknown, T][];
  cut: boolean;
  total: number | null;
  next: string | null;
};

const pageIn = (query: string): number => Number(/(?:^|&)page=(\d+)/u.exec(query)?.[1] ?? 0);
const at = (query: string, page: number): string =>
  query.replace(/(^|&)page=\d+/u, `$1page=${page}`);

const rowsIn = (got: unknown, key: string | undefined): Json[] =>
  list(key === undefined ? got : rec(got)[key]);
const result = <T>({ rows, cut, total }: State<T>): Listed<T> => ({
  rows: [...rows.values()],
  cut,
  total,
});

/** 前から 1 つずつ読めば、増えても同じ行がもう一度出るだけで、抜けない */
async function again(
  queries: readonly string[],
  read: (query: string) => Promise<unknown>,
): Promise<unknown[]> {
  const got: unknown[] = [];
  // oxlint-disable-next-line no-restricted-syntax, no-await-in-loop -- 前から 1 つずつ読む
  for (const query of queries) got.push(await read(query));
  return got;
}

export function openLists(
  api: Api,
  {
    base,
    since,
    maxRows,
    cache,
  }: { base: string; since: number | null; maxRows: number; cache: string },
) {
  const files = new Set<string>();
  const split = (path: string): { bare: string; asked: string } => {
    const [bare = '', query = ''] = path.split('?');
    return {
      bare: `${base}/${bare}?`,
      asked: `${query === '' ? '' : `${query}&`}per_page=${PAGE}`,
    };
  };

  /** state の続きを読む。state を書き換えていくので、途中で落ちても、読めた所までが残る */
  async function follow<T>(state: State<T>, path: string, listing: Listing<T>): Promise<void> {
    const { id, shape, key, at: field, max = maxRows } = listing;
    const { rows } = state;
    const { bare, asked } = split(path);
    const read = (query: string): Promise<unknown> => api(`${bare}${query}`);
    /** 1 ページを足す。最後まで読んだら true */
    const take = (got: unknown, query: string): boolean => {
      const page = pageIn(query);
      const found = rowsIn(got, key);
      const wanted = found.filter(
        (row) => field === undefined || since === null || (time(row, field) ?? Infinity) >= since,
      );
      wanted.forEach((row) => {
        const name = row[id] ?? row;
        if (rows.size < max || rows.has(name)) rows.set(name, shape(row));
        else state.cut = true;
      });
      const link = nextOf(got);
      const more = link === undefined ? found.length === PAGE : link !== null;
      if (wanted.length < found.length) state.total = Infinity;
      // 最後のページまで詰まっていたら、その先を隠されている
      else if (!more && page === DEEPEST && found.length === PAGE) state.cut = true;
      else if (more && rows.size >= max) state.cut = true;
      const ended = state.cut || !more || wanted.length < found.length;
      state.next = ended ? null : (link ?? `${asked}&page=${page + 1}`);
      return ended;
    };
    /** 深いページを断られたら、読めた分は残す */
    const refused = (error: unknown): boolean => {
      if (rows.size === 0 || !(error instanceof ApiError) || error.status !== 422) return false;
      state.cut = true;
      state.next = null;
      return true;
    };
    /** 一番新しい行。変わっていなければ、その間にページはずれていない */
    const newest = async (): Promise<unknown> => {
      const got = await read(`${asked}&page=1`.replace(`per_page=${PAGE}`, 'per_page=1'));
      return rowsIn(got, key)[0]?.[id];
    };

    let last = 0;
    let top: unknown;
    let width = FEW;
    let together = true;
    // oxlint-disable-next-line no-restricted-syntax -- 次のページは、前のページの答えで決まる
    while (state.next !== null) {
      const query = state.next;
      const page = pageIn(query);
      // 上限までに要るページだけを読む
      const need = page + Math.ceil((max - rows.size) / PAGE);
      const size =
        !together || page < 2 || last < LONG ? 1 : Math.min(width, last - page + 1, need - page);
      if (size < 2) {
        let got: unknown;
        try {
          // oxlint-disable-next-line no-await-in-loop -- 上と同じ
          got = await read(query);
        } catch (error) {
          if (refused(error)) return;
          throw error;
        }
        if (key !== undefined && page === 1) state.total = num(rec(got), 'total_count') || Infinity;
        if (page === 1) top = rowsIn(got, key)[0]?.[id];
        last = pageIn(nextOf(got) ?? '') === 0 ? 0 : (lastOf(got) ?? last);
        take(got, query);
        continue;
      }
      const queries = Array.from({ length: size }, (_, i) => at(query, page + i));
      let got: unknown[];
      try {
        // oxlint-disable-next-line no-await-in-loop -- 上と同じ
        got = await pool(queries, size, read);
      } catch (error) {
        if (!(error instanceof ApiError) || error.status !== 422) throw error;
        // どのページから断られるかを、1 つずつ確かめる
        together = false;
        continue;
      }
      // 同時に読んでいる間に新しい行が増えると、ページの境目の行が、どちらのページにも出ないことがある
      // oxlint-disable-next-line no-await-in-loop -- 上と同じ
      const now = await newest();
      const moved = top !== now;
      top = now;
      // oxlint-disable-next-line no-await-in-loop -- 上と同じ
      if (moved) got = await again(queries, read);
      // 最後まで読んだページで止まる
      got.some((one, i) => take(one, queries[i] ?? ''));
      width = Math.min(width * 2, MANY);
    }
  }

  const start = <T>(path: string): State<T> => ({
    rows: new Map(),
    cut: false,
    total: Infinity,
    next: `${split(path).asked}&page=1`,
  });

  async function pages<T>(path: string, listing: Listing<T>): Promise<Listed<T>> {
    const state = start<T>(path);
    await follow(state, path, listing);
    return result(state);
  }

  /** 残した後に増えたか変わったものを読んで、前の行と合わせる */
  async function refresh<T>(state: State<T>, savedAt: number, listing: Listing<T>): Promise<void> {
    const { id, key, shape, max = maxRows, changed } = listing;
    if (changed === undefined) return;
    const { path, at: field, from = Infinity } = changed([...state.rows.values()]);
    const until = Math.min(from, savedAt - SKEW);
    const { bare, asked } = split(path);
    const fresh = new Map<unknown, T>();
    // oxlint-disable-next-line no-restricted-syntax -- 次のページは、前のページの答えで決まる
    for (let next: string | null = `${asked}&page=1`; next !== null;) {
      // oxlint-disable-next-line no-await-in-loop -- 上と同じ
      const got = await api(`${bare}${next}`);
      const found = rowsIn(got, key);
      if (key !== undefined && pageIn(next) === 1 && state.total !== Infinity)
        state.total = num(rec(got), 'total_count');
      found.forEach((row) => {
        const name = row[id] ?? row;
        // 前に読んでいない古い行は、続きか、上限の外にある
        if (state.rows.has(name)) state.rows.set(name, shape(row));
        else if ((time(row, 'created_at') ?? 0) >= savedAt - SKEW) fresh.set(name, shape(row));
      });
      const link = nextOf(got);
      const more = link === undefined ? found.length === PAGE : link !== null;
      const ended = !more || found.some((row) => (time(row, field) ?? 0) < until);
      next = ended ? null : (link ?? `${asked}&page=${pageIn(next) + 1}`);
    }
    const merged = [...fresh, ...state.rows];
    if (merged.length > max) state.cut = true;
    state.rows = new Map(merged.slice(0, max));
    if (state.cut) state.next = null;
    // 消された行の分だけ、前にずれているかもしれないので、1 ページ戻る
    else if (state.next !== null) state.next = at(state.next, Math.max(1, pageIn(state.next) - 1));
  }

  async function kept<T>(path: string, listing: Listing<T>): Promise<Listed<T>> {
    const file = join(cache, `list-${path.replaceAll(/\W+/gu, '-')}.json.gz`);
    const key = JSON.stringify(['1', path, since, listing.max ?? maxRows]);
    files.add(file);
    const startedAt = Date.now();
    const had = await recall<Saved<T>>(file, key);
    let state = start<T>(path);
    if (had !== undefined && startedAt - had.startedAt < FRESH) {
      state = { ...had, rows: new Map(had.rows), total: had.total ?? Infinity };
      // 読み直しの途中で止まっても、前に残したものは、そのまま使える
      await refresh(state, had.startedAt, listing);
    }
    try {
      await follow(state, path, listing);
    } finally {
      const { rows, cut, total, next } = state;
      const left: Saved<T> = {
        startedAt,
        rows: [...rows],
        cut,
        total: total === Infinity ? null : total,
        next,
      };
      if (rows.size > 0) await save(file, key, left);
    }
    return result(state);
  }

  return {
    pages,
    kept,
    finish: async (): Promise<void> => {
      await Promise.all([...files].map((file) => rm(file, { force: true })));
    },
  };
}
