/** PR と、そのコミット、ファイル、レビューを読む。閉じた PR は控える。 */
import { join } from 'node:path';

import { pool, ApiError, RateLimitError } from '../github/client.ts';
import { rec, str, num, time } from '../json.ts';
import { once } from '../once.ts';
import { bulk, type Detail } from './bulk.ts';
import { recall, save, cached } from './cache.ts';
import {
  type Listed,
  commitOf,
  fileOf,
  maybeAccount,
  listedOf,
  pullOf,
  raw,
  accountOf,
} from './shapes.ts';
import { type Source, updated } from './source.ts';
import type { PullData, ReviewData } from './types.ts';

export function openPulls({ api, base, options, gap, reading, pages, all }: Source) {
  const { cache, maxPulls } = options;
  /** 開き直して、また閉じた PR は読み直す */
  const detailOf = ({ number, closedAt }: Listed): [file: string, key: string | null] => [
    join(cache, `pull-${number}.json`),
    closedAt === null ? null : `4 ${new Date(closedAt).toISOString().replace('.000Z', 'Z')}`,
  ];
  /** 閉じた後のレビューもあるので、最後に動いた時刻を見る */
  const reviewsOf = ({ number, state, updatedAt }: Listed): [file: string, key: string | null] => [
    join(cache, `reviews-${number}.json`),
    state === 'open' ? null : `1 ${updatedAt}`,
  ];
  /** 閉じた PR のうち、控えに無いものをまとめて読んで控える。読めなかったものは、後で 1 本ずつ読む */
  const prepare = async (rows: readonly Listed[]): Promise<void> => {
    const { graph } = options;
    if (graph === undefined) return;
    const wanted = await pool(rows, 32, async (row) => {
      const [file, key] = detailOf(row);
      return key !== null && (await recall(file, key)) === undefined ? [row] : [];
    });
    const byNumber = new Map(wanted.flat().map((row) => [row.number, row]));
    await bulk(graph, options.repo, [...byNumber.keys()], async ({ number, detail, reviews }) => {
      const row = byNumber.get(number);
      if (row === undefined) return;
      const [[file, key], [reviewFile, reviewKey]] = [detailOf(row), reviewsOf(row)];
      if (key !== null) await save(file, key, detail);
      if (reviews !== null && reviewKey !== null) await save(reviewFile, reviewKey, reviews);
    });
  };

  const readDetail = (row: Listed): Promise<Detail> => {
    const { number } = row;
    const [file, closed] = detailOf(row);
    return cached(file, closed, async () => {
      const [single, commits, files] = await Promise.all([
        api(`${base}/pulls/${number}`).then(rec),
        // GitHub が返すのは、コミットは 250 個、ファイルは 3,000 個まで
        pages(`pulls/${number}/commits`, { id: 'sha', max: 250, shape: commitOf }),
        pages(`pulls/${number}/files`, { id: 'filename', max: 3000, shape: fileOf }),
      ]);
      return {
        mergedBy: maybeAccount(single['merged_by']),
        mergeable: closed === null ? str(single, 'mergeable_state') || null : null,
        commitCount: num(single, 'commits'),
        fileCount: num(single, 'changed_files'),
        additions: num(single, 'additions'),
        deletions: num(single, 'deletions'),
        commits: commits.rows,
        files: files.rows,
      };
    });
  };

  const pulls = once(() =>
    reading('pulls', async () => {
      const path = 'pulls?state=all&sort=created&direction=desc';
      const rows = await all('pulls', path, {
        id: 'number',
        at: 'created_at',
        max: maxPulls,
        shape: listedOf,
        changed: updated('pulls?state=all'),
      });
      await prepare(rows);
      let broken = 0;
      const got = await pool(rows, 8, async (row): Promise<PullData[]> => {
        try {
          return [pullOf(row, await readDetail(row))];
        } catch (error) {
          // 上限と権限は、どの PR でも同じ。1 本だけの不調なら、その PR だけを外して続ける
          const same = error instanceof ApiError && [401, 403].includes(error.status);
          if (error instanceof RateLimitError || same) throw error;
          broken += 1;
          return [];
        }
      });
      const found = got.flat().toSorted((a, b) => a.number - b.number);
      if (broken > 0 && found.length === 0) throw new Error('PR を 1 本も読めなかった');
      if (broken > 0)
        gap('pulls', 'failed', `${broken} 本は、読んでいる途中で落ちたので入っていない`);
      const short = found.filter((pr) => pr.commits.length < pr.commitCount);
      if (short.length > 0)
        gap(
          'pulls',
          'limit',
          `${short.length} 本は、コミットが 250 個で切れている（GitHub の上限）`,
        );
      const wide = found.filter((pr) => pr.files.length < pr.fileCount);
      if (wide.length > 0)
        gap(
          'pulls',
          'limit',
          `${wide.length} 本は、ファイルが 3,000 個で切れている（GitHub の上限）`,
        );
      return found;
    }),
  );

  const reviews = once(async () => {
    const listed = await pulls();
    return reading('reviews', async () => {
      const got = await pool(listed, 8, (pr) => {
        const [file, key] = reviewsOf(pr);
        return cached(file, key, async () => {
          const rows = await all('reviews', `pulls/${pr.number}/reviews`, {
            id: 'id',
            shape: raw,
          });
          return rows.flatMap((row): ReviewData[] => {
            const submittedAt = time(row, 'submitted_at');
            // まだ送っていないレビューは、書いている本人にだけ見える
            if (submittedAt === null) return [];
            return [
              {
                id: num(row, 'id'),
                number: pr.number,
                author: accountOf(row['user']),
                state: str(row, 'state'),
                sha: str(row, 'commit_id'),
                submittedAt,
              },
            ];
          });
        });
      });
      return got.flat();
    });
  });
  return { pulls, reviews };
}
