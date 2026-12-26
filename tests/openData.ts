/** にせの GitHub から、データの読み口を開く */
import { openData } from '../src/data/read.ts';
import type { DataOptions } from '../src/data/source.ts';
import { type Api, RateLimitError } from '../src/github/client.ts';
import { fakeGitHub, type FakePull, type FakeRepo, NOW } from './fakeGitHub.ts';
import { temp } from './temp.ts';

export const pulls = (count: number, over: Partial<FakePull> = {}): FakePull[] =>
  Array.from({ length: count }, (_, i) => ({
    title: `✨ ${i}`,
    opened: count - i + 1,
    merged: count - i,
    ...over,
  }));

export async function open(
  repo: FakeRepo,
  over: Partial<DataOptions> = {},
  wrap: (api: Api) => Api = (api) => api,
) {
  const { api, calls } = fakeGitHub({ 'acme/web': repo });
  const options = { repo: 'acme/web', since: null, maxPulls: 5000, cache: await temp(), ...over };
  return { data: await openData(wrap(api), options), calls };
}
/** 決めた回数だけ答えたら、上限に当たる */
export const only =
  (count: number) =>
  (api: Api): Api => {
    let left = count;
    return async (path) => {
      left -= 1;
      if (left < 0) throw new RateLimitError(403, path, NOW);
      return api(path);
    };
  };
export const gaps = (rows: { data: string; gaps: { text: string }[] }[], data: string): string =>
  rows
    .find((row) => row.data === data)
    ?.gaps.map(({ text }) => text)
    .join('\n') ?? '';
