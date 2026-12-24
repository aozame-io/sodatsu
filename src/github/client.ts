/** GitHub の REST を読む。gh があれば gh api、無ければ GITHUB_TOKEN か GH_TOKEN で fetch する。 */
import { execFile } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';

import { type Json, list, rec } from '../json.ts';

/** `repos/acme/web/pulls` のような道を渡すと、答えの JSON が返る */
export type Api = (path: string) => Promise<unknown>;

const run = promisify(execFile);

async function viaGh(path: string): Promise<unknown> {
  try {
    const { stdout } = await run('gh', ['api', path], { maxBuffer: 256 * 1024 * 1024 });
    return JSON.parse(stdout) as unknown;
  } catch (error) {
    const said = String(rec(error)['stderr'] ?? error).trim().slice(0, 200);
    throw new Error(`gh api ${path}: ${said}`);
  }
}

async function viaFetch(path: string): Promise<unknown> {
  const token = process.env['GH_TOKEN'] ?? process.env['GITHUB_TOKEN'];
  const res = await fetch(`https://api.github.com/${path}`, {
    headers: {
      accept: 'application/vnd.github+json',
      'user-agent': 'sodatsu',
      ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
    },
  });
  if (!res.ok) throw new Error(`GET ${path}: HTTP ${res.status}`);
  return res.json();
}

/** 断られた（4xx）のでなければ、少し待って 2 回まで読み直す */
export function retrying(api: Api, wait = 1000): Api {
  return async (path) => {
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await api(path);
      } catch (error) {
        if (attempt === 3 || /HTTP 4\d\d/.test(String(error))) throw error;
        await sleep(wait * attempt);
      }
    }
  };
}

export async function connect(): Promise<Api> {
  const gh = await run('gh', ['--version']).then(
    () => true,
    () => false,
  );
  return retrying(gh ? viaGh : viaFetch);
}

/** per_page=100 でページを順に読む。key は、ワークフローの実行のように配列が包まれているとき */
export async function pages(api: Api, path: string, max: number, key?: string): Promise<Json[]> {
  const out: Json[] = [];
  for (let page = 1; page <= max; page += 1) {
    const got = await api(`${path}${path.includes('?') ? '&' : '?'}per_page=100&page=${page}`);
    const rows = list(key === undefined ? got : rec(got)[key]);
    out.push(...rows);
    if (rows.length < 100) break;
  }
  return out;
}

/** 同時に limit 個まで。順番は入力と同じ */
export async function pool<T, R>(
  items: readonly T[],
  limit: number,
  work: (item: T) => Promise<R>,
): Promise<R[]> {
  const out = new Array<R>(items.length);
  const queue = items.entries();
  const worker = async (): Promise<void> => {
    for (const [index, item] of queue) out[index] = await work(item);
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}
