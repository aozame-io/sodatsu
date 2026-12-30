/** 見本のための、作り物のパッケージの置き場と弱点の一覧。どの番号も、本物ではない。 */
import type { Ask } from '../src/data/ask.ts';
import { list, rec } from '../src/json.ts';

/** 書いていないものは、入っている版がいちばん新しい */
const LATEST: Readonly<Record<string, string>> = {
  preact: '1.4.2',
  valibot: '2.1.0',
  vitest: '3.0.1',
  typescript: '1.0.3',
  msw: '2.0.0',
};
const STOPPED = new Set(['msw']);
const FLAWS = [
  { id: 'DEMO-0001', name: 'hono', level: 'HIGH', fixed: '1.0.4', summary: '見本: 確かめを抜ける' },
  { id: 'DEMO-0002', name: 'vite', level: 'MODERATE', fixed: '1.2.0', summary: '見本: 中が読める' },
  { id: 'DEMO-0003', name: 'cookie', level: 'LOW', fixed: null, summary: '見本: 長い名前で遅い' },
];

const answer = (url: string, body?: object): object => {
  if (body !== undefined)
    return {
      results: list(rec(body)['queries']).map((query) => ({
        vulns: FLAWS.filter(({ name }) => name === rec(query['package'])['name']).map(({ id }) => ({
          id,
          modified: '1',
        })),
      })),
    };
  const flaw = FLAWS.find(({ id }) => url.endsWith(id));
  if (flaw !== undefined)
    return {
      summary: flaw.summary,
      database_specific: { severity: flaw.level },
      affected: [
        {
          package: { ecosystem: 'npm', name: flaw.name },
          ranges: [
            {
              type: 'SEMVER',
              events: [
                { introduced: '0' },
                ...(flaw.fixed === null ? [] : [{ fixed: flaw.fixed }]),
              ],
            },
          ],
        },
      ],
    };
  const name = /-\/package\/([^/]+)\//u.exec(url)?.[1];
  if (name !== undefined) return { latest: LATEST[name] ?? '1.0.0' };
  const own = new URL(url).pathname.split('/')[1] ?? '';
  return STOPPED.has(own) ? { deprecated: '見本' } : {};
};
export const demoAsk: Ask = (url, body) => Promise.resolve(JSON.stringify(answer(url, body)));
