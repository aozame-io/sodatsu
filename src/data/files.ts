/** リポジトリのファイルと、ビルドした成果物の大きさを読む。クローンがあればそこから、無ければ GitHub から。 */
import { join } from 'node:path';

import { pool } from '../github/client.ts';
import { list, num, rec, str, time } from '../json.ts';
import { once } from '../once.ts';
import { cached } from './cache.ts';
import { blobsIn, changesIn, isShallow, treeIn } from './git.ts';
import { raw } from './shapes.ts';
import type { Source } from './source.ts';
import type { ArtifactData, FileHistory, TreeFileData } from './types.ts';

/** 成果物は、画面写真などで何万個もあることがある */
const MOST = 2000;

export function openFiles({ api, base, options, gap, reading, pages }: Source, branch: string) {
  const { clone, cache, since } = options;

  const files = once(() =>
    reading('files', async (): Promise<TreeFileData[]> => {
      if (clone !== undefined) return treeIn(clone);
      gap('files', 'setting', '設定の clone が無いので、行数は分からない');
      const got = rec(await api(`${base}/git/trees/${encodeURIComponent(branch)}?recursive=1`));
      if (got['truncated'] === true)
        gap('files', 'limit', 'ファイルが多すぎて、GitHub が途中までしか返さなかった');
      return list(got['tree'])
        .filter((row) => row['type'] === 'blob')
        .map((row) => ({
          path: str(row, 'path'),
          bytes: num(row, 'size'),
          lines: null,
          blob: str(row, 'sha'),
        }));
    }),
  );

  const fileHistory = once(async (): Promise<FileHistory | null> => {
    if (clone === undefined || (await isShallow(clone))) return null;
    const { landed, changes } = await changesIn(clone);
    // 同じ版を、いくつもの指標が見る
    const trees = new Map<string, Promise<TreeFileData[]>>();
    const treeOf = (sha: string): Promise<TreeFileData[]> => {
      const tree = trees.get(sha) ?? treeIn(clone, sha);
      trees.set(sha, tree);
      return tree;
    };
    const kept = landed.filter(({ at }) => at >= (since ?? 0));
    return {
      changes,
      since: kept.at(-1)?.at ?? null,
      // それぞれの時刻に、既定ブランチの先頭だった版
      treesAt: (times) =>
        pool(times, 4, (at) => {
          const commit = kept.find((one) => one.at <= at);
          return commit === undefined ? Promise.resolve([]) : treeOf(commit.sha);
        }),
    };
  });

  const contents = (blobs: readonly string[]): Promise<string[]> =>
    clone === undefined
      ? pool(blobs, 8, (blob) =>
          cached(join(cache, `blob-${blob}.json`), '1', async () => {
            const got = rec(await api(`${base}/git/blobs/${blob}`));
            return Buffer.from(str(got, 'content'), 'base64').toString('utf8');
          }),
        )
      : blobsIn(clone, blobs);

  const artifacts = once(() =>
    reading('artifacts', async (): Promise<ArtifactData[]> => {
      const { rows, cut } = await pages('actions/artifacts', {
        id: 'id',
        key: 'artifacts',
        at: 'created_at',
        max: MOST,
        shape: raw,
      });
      if (cut)
        gap('artifacts', 'limit', `新しい方から ${rows.length.toLocaleString('ja-JP')} 個だけ`);
      return rows
        .map((row): ArtifactData => {
          const run = rec(row['workflow_run']);
          return {
            id: num(row, 'id'),
            name: str(row, 'name'),
            bytes: num(row, 'size_in_bytes'),
            run: num(run, 'id') || null,
            sha: str(run, 'head_sha') || null,
            branch: str(run, 'head_branch') || null,
            fork: run['head_repository_id'] !== run['repository_id'],
            createdAt: time(row, 'created_at') ?? 0,
          };
        })
        .toSorted((a, b) => a.createdAt - b.createdAt);
    }),
  );

  return { files, fileHistory, contents, artifacts };
}
