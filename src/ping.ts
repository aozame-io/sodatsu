/** 設定の sites に書いた URL を 1 回ずつ確かめて、結果をファイルに 1 行ずつ足す。どこへも送らない。 */
import { appendFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

import { UsageError } from './errors.ts';
import type { Site } from './github/repo.ts';
import { rec } from './json.ts';

/** 答えを待つ長さ */
const PATIENCE = 10_000;
/** 一瞬の途切れを「落ちた」にしないため、落ちていたら少し待ってもう一度だけ確かめる */
const AGAIN = 3000;

export type Ping = {
  site: string;
  at: string;
  ok: boolean;
  status: number | null;
  ms: number;
  /** 落ちた訳。決まった言葉だけで、URL や答えの中身は書かない */
  reason: string | null;
};
type Options = {
  fetch?: (url: string, init: RequestInit) => Promise<Response>;
  now?: () => number;
  rest?: (ms: number) => Promise<unknown>;
};

/** 名前と URL を確かめる。訳に URL は書かない。公開のログに出ることがある */
export function checkSites(sites: readonly Site[]): void {
  const wrong = sites.findIndex(
    ({ name, url }) => name.trim() === '' || !/^https?:$/u.test(URL.parse(url)?.protocol ?? ''),
  );
  if (wrong !== -1)
    throw new UsageError(
      `sites の ${wrong + 1} 番目に、名前が無いか、url が http か https で始まっていない`,
    );
  if (new Set(sites.map(({ name }) => name.trim())).size < sites.length)
    throw new UsageError('sites に同じ名前が 2 つある');
}

const whyOf = (error: unknown): string => {
  const { code, cause } = rec(error);
  const said = [
    ...(error instanceof Error ? [error.name, error.message] : []),
    ...[code, rec(cause)['code']].filter((one) => typeof one === 'string'),
  ].join(' ');
  if (/timeout|timed out|abort/iu.test(said)) return '時間切れ';
  if (/ENOTFOUND|EAI_AGAIN|dns|resolve/iu.test(said)) return '名前を引けない';
  if (/cert|ssl|tls/iu.test(said)) return '証明書';
  return 'つながらない';
};

async function once({ name, url, status, contains }: Site, options: Options): Promise<Ping> {
  const { fetch: ask = fetch, now = Date.now } = options;
  const start = now();
  const row = (ok: boolean, got: number | null, reason: string | null): Ping => ({
    site: name.trim(),
    at: new Date(start).toISOString(),
    ok,
    status: got,
    ms: now() - start,
    reason,
  });
  try {
    const res = await ask(url, {
      signal: AbortSignal.timeout(PATIENCE),
      headers: { 'user-agent': 'sodatsu', 'cache-control': 'no-cache' },
    });
    const body = await res.text();
    if (status === undefined ? !res.ok : res.status !== status)
      return row(false, res.status, `HTTP ${res.status}`);
    if (contains !== undefined && !body.includes(contains))
      return row(false, res.status, '決めた文字が無い');
    return row(true, res.status, null);
  } catch (error) {
    return row(false, null, whyOf(error));
  }
}

export const ping = (sites: readonly Site[], options: Options = {}): Promise<Ping[]> =>
  Promise.all(
    sites.map(async (site) => {
      const first = await once(site, options);
      if (first.ok) return first;
      await (options.rest ?? sleep)(AGAIN);
      return once(site, options);
    }),
  );

export async function record(file: string, rows: readonly Ping[]): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  await appendFile(file, rows.map((row) => `${JSON.stringify(row)}\n`).join(''));
}
