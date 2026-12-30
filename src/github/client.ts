/** GitHub の REST を読む。GH_TOKEN か GITHUB_TOKEN があれば fetch、無ければ gh api。くわしくは usesGh。 */
import { setTimeout as sleep } from 'node:timers/promises';

import { rec, str } from '../json.ts';
import { command } from '../run.ts';

/** `repos/acme/web/pulls` のような道を渡すと、答えの JSON が返る */
export type Api = (path: string) => Promise<unknown>;

/** 成果物のような、JSON でないものを読む */
export type Download = (path: string) => Promise<Uint8Array>;

/** GraphQL で読む。答えの JSON が返る */
export type Graph = (query: string, variables: Record<string, string>) => Promise<unknown>;

/** GitHub が断った。message には道（リポジトリの名前）が入るので、そのまま公開の場所に書かない */
export class ApiError extends Error {
  override name = 'ApiError';
  readonly status: number;
  constructor(status: number, path: string, said = '') {
    super(`GET ${path}: HTTP ${status}${said === '' ? '' : ` ${said.slice(0, 200)}`}`);
    this.status = status;
  }
}
/** 回数の上限に当たった。at は、また読めるようになる時刻 */
export class RateLimitError extends ApiError {
  override name = 'RateLimitError';
  readonly at: number;
  constructor(status: number, path: string, at: number) {
    super(status, path, 'rate limit');
    this.at = at;
  }
}

type Answer = { status: number; header: (name: string) => string | null; body: string };

async function viaGh(path: string): Promise<Answer> {
  const args = ['api', '--include', path];
  const said = await command('gh', args, { maxBuffer: 256 * 1024 * 1024 }).then(
    ({ stdout }) => stdout,
    (error: unknown) => {
      // 断られたときも、答えは標準出力に出る。無ければ、つながらなかったなど
      const { stdout } = rec(error);
      if (typeof stdout === 'string' && stdout.startsWith('HTTP/')) return stdout;
      throw new Error(
        `gh api ${path}: ${String(rec(error)['stderr'] ?? error)
          .trim()
          .slice(0, 200)}`,
      );
    },
  );
  const [head = ''] = said.split(/\r?\n\r?\n/u, 1);
  const [first = '', ...lines] = head.split(/\r?\n/u);
  const fields = new Map(
    lines.map((line) => [
      line.split(':', 1)[0]?.toLowerCase() ?? '',
      line.slice(line.indexOf(':') + 1).trim(),
    ]),
  );
  return {
    status: Number(first.split(' ')[1]),
    header: (name) => fields.get(name) ?? null,
    body: said.slice(head.length).trimStart(),
  };
}

function headers(): Record<string, string> {
  const token = process.env['GH_TOKEN'] ?? process.env['GITHUB_TOKEN'];
  return {
    accept: 'application/vnd.github+json',
    'user-agent': 'sodatsu',
    ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
  };
}

async function viaFetch(path: string): Promise<Answer> {
  const res = await fetch(`https://api.github.com/${path}`, { headers: headers() });
  return { status: res.status, header: (name) => res.headers.get(name), body: await res.text() };
}

const nexts = new WeakMap<object, string | null>();
const lasts = new WeakMap<object, number>();
/**
 * 一覧の答えの、次のページの問い合わせ（`after=…&per_page=100`）。最後のページなら null、分からなければ undefined。
 * 大きなリポジトリの Issue は、ページの番号では読めず、GitHub が教えるこの続きでしか読めない
 */
export const nextOf = (answer: unknown): string | null | undefined =>
  typeof answer === 'object' && answer !== null ? nexts.get(answer) : undefined;

/** 一覧の最後のページの番号。GitHub が教えない一覧（大きなリポジトリの Issue など）では undefined */
export const lastOf = (answer: unknown): number | undefined =>
  typeof answer === 'object' && answer !== null ? lasts.get(answer) : undefined;

/** 答えを JSON にするか、断られた訳を投げる */
export function readAnswer(
  path: string,
  { status, header, body }: Answer,
  now = Date.now(),
): unknown {
  if (status >= 200 && status < 300) {
    const answer = body === '' ? null : (JSON.parse(body) as unknown);
    const next = /<[^>?]*\?([^>]*)>;\s*rel="next"/u.exec(header('link') ?? '')?.[1] ?? null;
    const last = /<[^>]*[?&]page=(\d+)[^>]*>;\s*rel="last"/u.exec(header('link') ?? '')?.[1];
    if (typeof answer === 'object' && answer !== null) {
      nexts.set(answer, next);
      if (last !== undefined) lasts.set(answer, Number(last));
    }
    return answer;
  }
  throw refusal(path, { status, header, body }, now);
}

/** 断られた訳 */
function refusal(path: string, { status, header, body }: Answer, now = Date.now()): ApiError {
  if (status === 429 || status === 403) {
    // 短い間に呼びすぎたときは retry-after（秒）、1 時間の回数が尽きたときは reset（1970 年からの秒）が付く
    const after = header('retry-after');
    if (after !== null) return new RateLimitError(status, path, now + Number(after) * 1000);
    if (header('x-ratelimit-remaining') === '0')
      return new RateLimitError(status, path, Number(header('x-ratelimit-reset')) * 1000);
    if (status === 429 || /rate limit/iu.test(body))
      return new RateLimitError(status, path, now + 60_000);
  }
  return new ApiError(status, path, body);
}

/** これより短い待ちは、断りなく待つ */
const SHORT = 2 * 60_000;

/**
 * つながらないときと 5xx は、少し待って 2 回まで読み直す。回数の上限は、すぐ戻るか、wait なら待つ。
 * ほかの 4xx は、読み直しても同じなので、すぐ投げる
 */
export function retrying<T>(
  read: (path: string) => Promise<T>,
  {
    pause = 1000,
    wait = false,
    now = Date.now,
    rest = sleep,
  }: {
    pause?: number;
    wait?: boolean;
    now?: () => number;
    rest?: (ms: number) => Promise<unknown>;
  } = {},
): (path: string) => Promise<T> {
  return async (path) => {
    let failed = 0;
    let limited = 0;
    // oxlint-disable-next-line no-restricted-syntax -- 読めるか、あきらめるまで繰り返す
    for (;;) {
      try {
        // oxlint-disable-next-line no-await-in-loop -- 上と同じ
        return await read(path);
      } catch (error) {
        if (error instanceof RateLimitError) {
          const left = Math.max(0, error.at - now());
          limited += 1;
          if (limited > 5 || (left > SHORT && !wait)) throw error;
          // 時計のずれの分、少し余計に待つ
          // oxlint-disable-next-line no-await-in-loop -- 待ってから、もう一度読む
          await rest(left + pause);
          continue;
        }
        failed += 1;
        const refused = error instanceof ApiError && error.status < 500;
        if (failed === 3 || refused) throw error;
        // oxlint-disable-next-line no-await-in-loop -- 待ってから、もう一度読む
        await rest(pause * failed);
      }
    }
  };
}

/** gh は、見出しを付けると中身と混ざるので、付けずに読む */
async function bytesViaGh(path: string): Promise<Uint8Array> {
  try {
    const ran = await command('gh', ['api', path], {
      encoding: 'buffer',
      maxBuffer: 512 * 1024 * 1024,
    });
    return ran.stdout;
  } catch (error) {
    const said = String(rec(error)['stderr'] ?? error);
    const status = Number(/\bHTTP (\d+)\b/u.exec(said)?.[1]);
    if (!Number.isFinite(status)) throw error;
    throw refusal(path, { status, header: () => null, body: said });
  }
}

async function bytesViaFetch(path: string): Promise<Uint8Array> {
  const res = await fetch(`https://api.github.com/${path}`, { headers: headers() });
  if (!res.ok)
    throw refusal(path, {
      status: res.status,
      header: (name) => res.headers.get(name),
      body: await res.text(),
    });
  return new Uint8Array(await res.arrayBuffer());
}

/**
 * gh で読むか。1 回ごとに gh を起こすと遅いので、トークンが渡されていれば、直に読む。
 * プロキシと、github.com でない GitHub は、gh に任せる
 */
async function usesGh(): Promise<boolean> {
  const { GH_TOKEN, GITHUB_TOKEN, GH_HOST, HTTPS_PROXY, https_proxy } = process.env;
  const direct =
    (GH_TOKEN ?? GITHUB_TOKEN ?? '') !== '' &&
    [GH_HOST, HTTPS_PROXY, https_proxy].every((value) => (value ?? '') === '');
  return (
    !direct &&
    (await command('gh', ['--version']).then(
      () => true,
      () => false,
    ))
  );
}

/** 成果物を読む口。断られ方と待ち方は、connect と同じ */
export async function connectDownload(options: { wait?: boolean } = {}): Promise<Download> {
  return retrying((await usesGh()) ? bytesViaGh : bytesViaFetch, options);
}

export async function connect(options: { wait?: boolean } = {}): Promise<Api> {
  const ask = (await usesGh()) ? viaGh : viaFetch;
  return retrying(async (path) => readAnswer(path, await ask(path)), options);
}

/** GraphQL の回数は、REST とは別に数えられる。使えなければ REST で読めるので、待たずに、すぐ投げる */
export async function connectGraph(): Promise<Graph> {
  if (await usesGh())
    return async (query, variables) => {
      const given = Object.entries(variables).flatMap(([name, value]) => [
        '-f',
        `${name}=${value}`,
      ]);
      const said = await command('gh', ['api', 'graphql', '-f', `query=${query}`, ...given], {
        maxBuffer: 512 * 1024 * 1024,
      }).catch((error: unknown) => {
        // 1 本だけ読めなくても gh は落ちるが、読めた分は出ている
        const stdout = str(rec(error), 'stdout');
        if (stdout === '') throw error;
        return { stdout };
      });
      return JSON.parse(said.stdout) as unknown;
    };
  return async (query, variables) => {
    const body = JSON.stringify({ query, variables });
    const res = await fetch('https://api.github.com/graphql', {
      method: 'POST',
      headers: headers(),
      body,
    });
    return readAnswer('graphql', {
      status: res.status,
      header: (name) => res.headers.get(name),
      body: await res.text(),
    });
  };
}

/** 同時に limit 個まで。順番は入力と同じ。どれかが落ちたら、新しいものは始めない */
export async function pool<T, R>(
  items: readonly T[],
  limit: number,
  work: (item: T) => Promise<R>,
): Promise<R[]> {
  const out: R[] = [];
  const queue = items.entries();
  let stopped = false;
  const worker = async (): Promise<void> => {
    // oxlint-disable-next-line no-restricted-syntax -- 同時に動くものどうしで、1 つの列から順に取る
    for (const [index, item] of queue) {
      if (stopped) return;
      try {
        // oxlint-disable-next-line no-await-in-loop -- 同時に limit 個までにするため、終わってから次を取る
        out[index] = await work(item);
      } catch (error) {
        stopped = true;
        throw error;
      }
    }
  };
  // 落ちても、始めていたものは終わるまで待つ。読めた分が控えに残り、次の続きになる
  const ended = await Promise.allSettled(
    Array.from({ length: Math.min(limit, items.length) }, worker),
  );
  const fell = ended.find((end) => end.status === 'rejected');
  if (fell !== undefined) throw fell.reason;
  return out;
}
