/**
 * Cloudflare Workers で動く、見るだけの配信。
 *
 * レポートは静的なファイルとして Cloudflare が配る。いまの状況は、1 分に 1 回だけ GitHub を読んで 1 か所
 * （Durable Object）に置き、全員に同じものを配る。見る人が何人いても、GitHub を読む回数は増えない。
 */
import { Hono } from 'hono';

import { messageOf } from '../errors.ts';
import { openAccess } from './access.ts';
import { readRepos } from './github.ts';
import { EVERY, LIVE_PATH, type LiveAnswer, type LiveState, type Settings } from './state.ts';

type Fetcher = { fetch: (request: Request) => Promise<Response> };
export type Env = {
  ASSETS: Fetcher;
  LIVE: { idFromName: (name: string) => unknown; get: (id: unknown) => Fetcher };
  SETTINGS: Settings;
  GITHUB_TOKEN?: string;
};
type Storage = {
  get: (key: string) => Promise<unknown>;
  put: (key: string, value: unknown) => Promise<void>;
};

const EMPTY: LiveState = { at: null, failedAt: null, repos: [] };
type Kept = { key: string; state: LiveState };

/** いまの状況を 1 つだけ持つ。世界で 1 つしか動かないので、読むのも書くのもここだけになる */
export class Live {
  readonly #storage: Storage;
  readonly #env: Env;
  constructor(context: { storage: Storage }, env: Env) {
    this.#storage = context.storage;
    this.#env = env;
  }

  /** 見せる相手かリポジトリを変えて出し直したら、前に読んだものは使わない。題名が公開に出てしまう */
  get #key(): string {
    const { audience, repos } = this.#env.SETTINGS;
    return JSON.stringify([audience, repos]);
  }

  async #read(): Promise<LiveState> {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- 下の refresh が書いたもの
    const kept = (await this.#storage.get('kept')) as Kept | undefined;
    return kept?.key === this.#key ? kept.state : EMPTY;
  }

  async #refresh(): Promise<void> {
    const { SETTINGS, GITHUB_TOKEN: token = '' } = this.#env;
    const now = Date.now();
    let state: LiveState;
    try {
      if (token === '') throw new Error('GITHUB_TOKEN が無い');
      const internal = SETTINGS.audience === 'internal';
      state = {
        at: now,
        failedAt: null,
        repos: await readRepos(SETTINGS.repos, { internal, token, now }),
      };
    } catch (error) {
      // 訳は Worker のログにだけ書く。前に読めたものは、時刻と一緒に残す
      console.error(`いまの状況を読めなかった: ${messageOf(error)}`);
      state = { ...(await this.#read()), failedAt: now };
    }
    await this.#storage.put('kept', { key: this.#key, state } satisfies Kept);
  }

  /** POST で読み直す。外からは呼べず、下の scheduled だけが呼ぶ */
  async fetch(request: Request): Promise<Response> {
    if (request.method === 'POST') await this.#refresh();
    return Response.json(await this.#read());
  }
}

const board = ({ LIVE }: Env): Fetcher => LIVE.get(LIVE.idFromName('live'));

/** 手元に置いたものを使い続ける、いちばん短い間隔 */
const LEAST = 5000;
/** 決まった時刻に動いてから、GitHub を読み終えるまで */
const READING = 2000;

/** 同じ場所で動く Worker どうしで使い回す、いまの状況。Durable Object を呼ぶのも、おおよそ 1 分に 1 回になる */
export function openState(now: () => number = Date.now) {
  let had: { state: LiveState; until: number } | null = null;
  return async (env: Env): Promise<LiveState> => {
    if (had !== null) {
      if (now() < had.until) return had.state;
      // 読み直している間に来た人には、前のものを渡す
      had.until = now() + LEAST;
    }
    const res = await board(env).fetch(new Request('https://live/'));
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- 上の Live が作ったもの
    const state = (await res.json()) as LiveState;
    const next = Math.max(state.at ?? 0, state.failedAt ?? 0) + EVERY + READING;
    had = { state, until: Math.min(Math.max(next, now() + LEAST), now() + EVERY) };
    return state;
  };
}

export function openApp() {
  const app = new Hono<{ Bindings: Env }>();
  const stateOf = openState();
  let access: ReturnType<typeof openAccess> | null = null;

  app.use(async (c, next) => {
    const { audience, access: given } = c.env.SETTINGS;
    // 'public' と書いてあるときだけ、誰にでも見せる
    if (audience !== 'public') {
      if (given === null)
        return c.text('Cloudflare Access の設定（live.access）が無いので、見せない。', 403);
      access ??= openAccess(given);
      const token = c.req.header('cf-access-jwt-assertion');
      if (token === undefined || !(await access(token)))
        return c.text('Cloudflare Access でサインインした人だけが見られる。', 403);
    }
    await next();
    return undefined;
  });
  app.get(`/${LIVE_PATH}`, async (c) => {
    const { audience, report } = c.env.SETTINGS;
    const answer: LiveAnswer = { ...(await stateOf(c.env)), now: Date.now(), report };
    c.header('cache-control', `${audience === 'public' ? 'public' : 'private'}, max-age=10`);
    return c.json(answer);
  });
  // 公開向けでは、レポートのファイルは Worker を通らずに配られる。ここに来るのは、内側向けと、無いファイル
  app.get('*', (c) => c.env.ASSETS.fetch(c.req.raw));
  return app;
}

const app = openApp();
export default {
  fetch: (request: Request, env: Env): Response | Promise<Response> => app.fetch(request, env),
  /** wrangler.jsonc の triggers で、1 分ごとに動く */
  scheduled: async (_event: unknown, env: Env): Promise<void> => {
    await board(env).fetch(new Request('https://live/', { method: 'POST' }));
  },
};
