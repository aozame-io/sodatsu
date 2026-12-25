import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { openData } from '../src/data/read.ts';
import type { Graph } from '../src/github/client.ts';
import { ago, fakeGitHub, type FakePull } from './fakeGitHub.ts';

const made: string[] = [];
afterAll(() => Promise.all(made.map((dir) => rm(dir, { recursive: true }))));
const pulls: FakePull[] = Array.from({ length: 50 }, (_, i) => ({
  title: `✨ ${i}`,
  opened: 60 - i,
  ...(i === 49 ? {} : { merged: 59 - i }),
}));

const of = (nodes: object[], totalCount = nodes.length) => ({ totalCount, nodes });
const pull = (number: number, over: object = {}) => ({
  number,
  additions: 3,
  deletions: 1,
  changedFiles: 1,
  mergedBy: { login: 'merger', __typename: 'Bot' },
  commits: of([
    {
      commit: {
        oid: `c${number}`,
        message: '直す\n\nAI-Work: tool=codex; active=60s',
        authoredDate: ago(9),
        committedDate: ago(8),
        parents: { totalCount: 2 },
        author: {
          name: 'x',
          email: '49699333+dependabot[bot]@users.noreply.github.com',
          user: null,
        },
      },
    },
  ]),
  files: of([{ path: 'src/a.ts', additions: 3, deletions: 1, changeType: 'DELETED' }]),
  reviews: of([
    {
      databaseId: 7,
      state: 'APPROVED',
      submittedAt: ago(7),
      commit: { oid: 'z' },
      author: { login: 'aki', __typename: 'User' },
    },
    { databaseId: 8, state: 'PENDING', submittedAt: null, commit: null, author: null },
  ]),
  ...over,
});
/** 頼まれた番号の PR を返す */
const graphOf = (row: (number: number) => object | null): { graph: Graph; asked: number[][] } => {
  const asked: number[][] = [];
  const graph: Graph = async (query) => {
    const numbers = [...query.matchAll(/number: (\d+)/gu)].map(([, number]) => Number(number));
    asked.push(numbers);
    return {
      data: {
        repository: Object.fromEntries(numbers.map((number) => [`p${number}`, row(number)])),
      },
    };
  };
  return { graph, asked };
};
const open = async (graph: Graph, dir?: string) => {
  const cache = dir ?? (await mkdtemp(join(tmpdir(), 'sodatsu-bulk-')));
  if (dir === undefined) made.push(cache);
  const { api, calls } = fakeGitHub({ 'acme/web': { pulls } });
  return {
    cache,
    calls,
    data: await openData(api, { repo: 'acme/web', since: null, maxPulls: 100, cache, graph }),
  };
};
const single = (calls: readonly string[]): string[] =>
  calls.filter((path) => /\/pulls\/\d+/u.test(path));

describe('PR をまとめて読む', () => {
  test('閉じた PR は 20 本ずつ読み、1 本ずつの API は、開いている PR にだけ使う', async () => {
    const { graph, asked } = graphOf((number) => pull(number));
    const { data, calls, cache } = await open(graph);
    const [first] = await data.pulls();
    expect(asked.map((numbers) => numbers.length)).toEqual([20, 20, 9]);
    expect(first).toMatchObject({
      number: 1,
      additions: 3,
      deletions: 1,
      commitCount: 1,
      fileCount: 1,
      mergeable: null,
      mergedBy: { login: 'merger[bot]', bot: true },
      commits: [{ sha: 'c1', author: { login: 'dependabot[bot]', bot: true }, merge: true }],
      files: [{ name: 'src/a.ts', status: 'removed', additions: 3, deletions: 1 }],
      aiWork: [{ tool: 'codex' }],
    });
    const reviews = await data.reviews();
    expect(reviews).toHaveLength(49);
    expect(reviews[0]).toMatchObject({
      id: 7,
      number: 1,
      author: { login: 'aki', bot: false },
      state: 'APPROVED',
      sha: 'z',
    });
    expect(new Set(single(calls).map((path) => /\/pulls\/(\d+)/u.exec(path)?.[1]))).toEqual(
      new Set(['50']),
    );
    // 2 回目は、控えから読む
    asked.length = 0;
    const opened = await open(graph, cache);
    await opened.data.pulls();
    expect(asked).toEqual([]);
  });

  test('読み切れない PR、返らなかった PR、レビューの多い PR は、1 本ずつ読む', async () => {
    const node = pull(1).commits.nodes[0] as object;
    const { graph } = graphOf((number) => {
      if (number === 1) return pull(1, { commits: of([node], 101) });
      if (number === 2) return pull(2, { files: null });
      if (number === 3) return null;
      if (number === 4) return pull(4, { reviews: of([], 101) });
      return pull(number);
    });
    const { data, calls } = await open(graph);
    expect(await data.pulls()).toHaveLength(50);
    await data.reviews();
    const read = (path: string): string[] =>
      calls.flatMap((call) => new RegExp(`/pulls/(\\d+)${path}`, 'u').exec(call)?.[1] ?? []);
    expect(read('/files').toSorted()).toEqual(['1', '2', '3', '50']);
    expect(read('/reviews').toSorted()).toEqual(['1', '2', '3', '4', '50']);
  });

  test('GraphQL が使えなければ、すぐにあきらめて、全部を 1 本ずつ読む', async () => {
    let tried = 0;
    const { data, calls } = await open(async () => {
      tried += 1;
      throw new Error('使えない');
    });
    expect(await data.pulls()).toHaveLength(50);
    expect(tried).toBe(3);
    expect(single(calls)).toHaveLength(150);
  });
});
