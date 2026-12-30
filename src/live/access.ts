/** Cloudflare Access を通った人かを、Worker の中でも確かめる。Access を付け忘れたり外したりしても、中身が出ない。 */
import { verifyWithJwks } from 'hono/jwt';

import { list, rec } from '../json.ts';
import type { Access } from './state.ts';

type Keys = NonNullable<Parameters<typeof verifyWithJwks>[1]['keys']>;

const HOUR = 3_600_000;
/** 合う鍵が無いときに読み直す間隔。でたらめな札を送り続けられても、鍵を読みに行きすぎない */
const PAUSE = 60_000;

export function openAccess({ team, aud }: Access) {
  const site = `https://${team}.cloudflareaccess.com`;
  let had: { keys: Keys; at: number } | null = null;
  const read = async (): Promise<Keys> => {
    const res = await fetch(`${site}/cdn-cgi/access/certs`);
    if (!res.ok) throw new Error(`Access の鍵を読めない（HTTP ${res.status}）`);
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- 形が違えば、下の確かめで合わずに断る
    const keys = list(rec(await res.json())['keys']) as unknown as Keys;
    had = { keys, at: Date.now() };
    return keys;
  };
  const passes = async (token: string, keys: Keys): Promise<boolean> => {
    try {
      const verification = { iss: site, aud };
      await verifyWithJwks(token, { keys, allowedAlgorithms: ['RS256'], verification });
      return true;
    } catch {
      return false;
    }
  };
  return async (token: string): Promise<boolean> => {
    const known = had;
    if (known === null || Date.now() - known.at > HOUR) return passes(token, await read());
    if (await passes(token, known.keys)) return true;
    // 鍵は入れ替わることがある
    return Date.now() - known.at > PAUSE && passes(token, await read());
  };
}
