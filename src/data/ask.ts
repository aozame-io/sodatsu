/** GitHub のほかの、公開されている所に聞く。 */

/** 答えの文字をそのまま返す。body を渡すと POST になる。答えが 2xx でなければ投げる */
export type Ask = (url: string, body?: object) => Promise<string>;

export class AskError extends Error {
  override name = 'AskError';
  readonly status: number;
  constructor(status: number) {
    // 名前や URL は、公開される CI のログに出さない
    super(`HTTP ${status}`);
    this.status = status;
  }
}

const TRIES = 3;
const LIMIT = 20_000;
const wait = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

export const askWeb: Ask = (url, body) => {
  const once = async (left: number): Promise<string> => {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(LIMIT),
      headers: { 'User-Agent': 'sodatsu', 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }),
    });
    if (res.ok) return res.text();
    if (left <= 1 || (res.status !== 429 && res.status < 500)) throw new AskError(res.status);
    await wait((TRIES - left + 1) * 1000);
    return once(left - 1);
  };
  return once(TRIES);
};
