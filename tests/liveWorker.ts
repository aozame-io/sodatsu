/** Worker を、Cloudflare の代わりの中で動かす */
import type { LiveAnswer, Settings } from '../src/live/state.ts';
import worker, { type Env, Live, openApp } from '../src/live/worker.ts';

export const PUBLIC: Settings = {
  audience: 'public',
  repos: ['acme/web'],
  report: 5,
  access: null,
};

const rollup = (state: string | null) => ({
  statusCheckRollup: state === null ? null : { state },
});
const pull = (number: number, state: string | null) => ({
  number,
  title: `himitsu ${number}`,
  commits: { nodes: [{ commit: rollup(state) }] },
});
const hoursAgo = (hours: number): string => new Date(Date.now() - hours * 3_600_000).toISOString();
export const row = (part: object = {}) => ({
  isPrivate: false,
  defaultBranchRef: { name: 'main', target: rollup('SUCCESS') },
  open: {
    totalCount: 7,
    nodes: [pull(1, 'PENDING'), pull(2, 'FAILURE'), pull(3, 'ERROR'), pull(4, null)],
  },
  merged: {
    nodes: [{ mergedAt: hoursAgo(1) }, { mergedAt: hoursAgo(23) }, { mergedAt: hoursAgo(25) }],
  },
  latestRelease: { tagName: 'v1', publishedAt: '2026-12-01T00:00:00Z' },
  ...part,
});

const real = globalThis.fetch;
export const restore = (): void => {
  globalThis.fetch = real;
};
/** GitHub と Access の代わり。頼まれたものを残す */
export function answering(answer: (url: string, body: string) => Response | Promise<Response>) {
  const asked: { url: string; body: string }[] = [];
  const fake = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const [url, body] = [
      input instanceof Request ? input.url : String(input),
      typeof init?.body === 'string' ? init.body : '',
    ];
    asked.push({ url, body });
    return answer(url, body);
  };
  globalThis.fetch = Object.assign(fake, { preconnect: real.preconnect });
  return asked;
}

export function open(settings: Settings, token = 'himitsu-token', kept = new Map()) {
  let calls = 0;
  const env: Env = {
    ASSETS: { fetch: async () => new Response('レポート') },
    LIVE: {
      idFromName: (name) => name,
      get: () => ({
        fetch: (request) => {
          calls += 1;
          return live.fetch(request);
        },
      }),
    },
    SETTINGS: settings,
    GITHUB_TOKEN: token,
  };
  const storage = {
    get: async (key: string): Promise<unknown> => kept.get(key),
    put: async (key: string, value: unknown) => {
      kept.set(key, value);
    },
  };
  const live = new Live({ storage }, env);
  const app = openApp();
  return {
    env,
    kept,
    calls: () => calls,
    tick: () => worker.scheduled(null, env),
    get: async (path: string, headers: Record<string, string> = {}): Promise<Response> =>
      app.request(path, { headers }, env),
  };
}
export const answerOf = async (res: Response): Promise<LiveAnswer> =>
  (await res.json()) as LiveAnswer;
export const statusOf = async (asked: Promise<Response>): Promise<number> => {
  const { status } = await asked;
  return status;
};
