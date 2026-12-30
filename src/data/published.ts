/** リリース、デプロイ、テスト結果と、GitHub の外の課題と障害を読む。 */
import { join } from 'node:path';

import { ApiError, pool, RateLimitError } from '../github/client.ts';
import { type Json, time, list, str, num } from '../json.ts';
import { sum } from '../math.ts';
import { once } from '../once.ts';
import { cached } from './cache.ts';
import { readOutside, ticketOf, incidentOf } from './outside.ts';
import { artifacts, folder } from './results.ts';
import { raw, accountOf } from './shapes.ts';
import type { Source } from './source.ts';
import type { MainCommitData, Gap, LatelyData, ReleaseData, DeploymentData } from './types.ts';
import { uptimeOf } from './uptime.ts';

/** いまの状態を見る環境の数と、環境ごとの回の数 */
const [PLACES, TRIES] = [10, 3];

class UnsettledError extends Error {
  override name = 'UnsettledError';
}

export function openPublished(
  { api, base, options, gap, narrowed, reading, all }: Source,
  commits: () => Promise<MainCommitData[]>,
) {
  const { since, cache } = options;
  const note = (kind: Gap['kind'], text: string): void => gap('results', kind, text);
  const outside = <T extends { id: string }>(
    data: 'tickets' | 'incidents' | 'uptime',
    shape: (row: Json) => T | null,
    at: (one: T) => number,
  ): (() => Promise<T[]>) =>
    once(() =>
      reading(data, async () => {
        const file = options.files?.[data];
        if (file === undefined) {
          gap(data, 'setting', `設定の files に ${data} を書いていない`);
          return [];
        }
        narrowed(data);
        const allOutside = await readOutside(file, shape, (kind, text) => gap(data, kind, text));
        return allOutside
          .filter((one) => at(one) >= (since ?? -Infinity))
          .toSorted((a, b) => at(a) - at(b));
      }),
    );

  const releases = once(() =>
    reading('releases', async () => {
      const rows = await all('releases', 'releases', { id: 'id', shape: raw });
      narrowed('releases');
      return rows
        .flatMap((row): ReleaseData[] => {
          const publishedAt = time(row, 'published_at');
          if (publishedAt === null || row['draft'] === true || publishedAt < (since ?? 0))
            return [];
          const assets = list(row['assets']);
          return [
            {
              tag: str(row, 'tag_name'),
              name: str(row, 'name'),
              body: str(row, 'body'),
              author: accountOf(row['author']),
              prerelease: row['prerelease'] === true,
              createdAt: time(row, 'created_at') ?? publishedAt,
              publishedAt,
              downloads:
                assets.length === 0 ? null : sum(assets.map((a) => num(a, 'download_count'))),
            },
          ];
        })
        .toSorted((a, b) => a.publishedAt - b.publishedAt);
    }),
  );
  const results = once(() =>
    reading('results', async () => {
      const { results: from = {}, download } = options;
      if (options.results === undefined) note('setting', '設定の results に場所を書いていない');
      const listing = { id: 'id', key: 'artifacts', at: 'created_at', shape: raw };
      // 名前が 1 つに決まっていれば、GitHub に絞ってもらう。ほかの成果物が何万個もあることがある
      const name =
        typeof from.artifacts === 'string' ? `?name=${encodeURIComponent(from.artifacts)}` : '';
      const [stored, local] = [
        from.artifacts === undefined
          ? []
          : await artifacts(
              await all('results', `actions/artifacts${name}`, listing),
              from.artifacts,
              {
                cache,
                gap: note,
                download: (id) => {
                  if (download === undefined) throw new Error('成果物を読む手段が無い');
                  return download(`${base}/actions/artifacts/${id}/zip`);
                },
              },
            ),
        from.folder === undefined ? [] : await folder(from.folder, commits, note),
      ];
      return [...stored, ...local]
        .filter(({ createdAt }) => createdAt >= (since ?? 0))
        .toSorted((a, b) => a.createdAt - b.createdAt);
    }),
  );
  const deployed = async (row: Json): Promise<DeploymentData> => {
    const id = num(row, 'id');
    const file = join(cache, `deployment-${id}.json`);
    const states = async (): Promise<Json[]> => {
      const path = `deployments/${id}/statuses`;
      const got = await all('deployments', path, { id: 'id', shape: raw });
      return got.filter((state) => ['success', 'failure', 'error'].includes(str(state, 'state')));
    };
    // 結果が決まるまでは控えない。決まった後に付く inactive は、次のデプロイに替わった印で、結果ではない
    const outcome = await cached(file, '1', async () => {
      const [first] = await states();
      if (first === undefined) throw new UnsettledError();
      return { result: str(first, 'state'), finishedAt: time(first, 'created_at') };
    }).catch((error: unknown) => {
      if (error instanceof UnsettledError) return { result: null, finishedAt: null };
      throw error;
    });
    return {
      id,
      environment: str(row, 'environment'),
      sha: str(row, 'sha'),
      ref: str(row, 'ref'),
      author: accountOf(row['creator']),
      createdAt: time(row, 'created_at') ?? 0,
      ...outcome,
    };
  };
  const deployments = once(() =>
    reading('deployments', async () => {
      const rows = await all('deployments', 'deployments', {
        id: 'id',
        at: 'created_at',
        shape: raw,
      });
      return pool(rows, 8, deployed);
    }),
  );
  // 全部のデプロイを読むと、1 回につき 1 度 API を呼ぶ。いまの状態だけなら、これで足りる
  const lately = once(async (): Promise<LatelyData[]> => {
    try {
      const rows = list(await api(`${base}/deployments?per_page=100`));
      const groups = [...Map.groupBy(rows, (row) => str(row, 'environment'))].slice(0, PLACES);
      return await pool(groups, 2, async ([environment, own]) => ({
        environment,
        deployments: await pool(own.slice(0, TRIES), TRIES, deployed),
      }));
    } catch (error) {
      if (!(error instanceof ApiError) || error instanceof RateLimitError) throw error;
      gap(
        'deployments',
        'failed',
        'いまの状態を読めなかった。トークンに deployments を読む権限が要る',
      );
      return [];
    }
  });

  return {
    releases,
    results,
    deployments,
    lately,
    tickets: outside('tickets', ticketOf, ({ createdAt }) => createdAt),
    incidents: outside('incidents', incidentOf, ({ startedAt }) => startedAt),
    uptime: outside('uptime', uptimeOf, ({ at }) => at),
  };
}
