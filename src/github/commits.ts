/** コミット 1 つが変えたファイルを読む。コミットは変わらないので控える。 */
import { join } from 'node:path';

import { list, rec, str } from '../json.ts';
import { keep, kept } from './cache.ts';
import type { Api } from './client.ts';

/** 300 個まで。GitHub の 1 ページ分 */
export async function readCommitFiles(
  api: Api,
  base: string,
  cache: string,
  sha: string,
): Promise<string[]> {
  const file = join(cache, `commit-${sha}.json`);
  const cached = await kept<{ files: string[] }>(file, 1);
  if (cached !== null) return cached.files;
  const files = list(rec(await api(`${base}/commits/${sha}`))['files']).map((row) => str(row, 'filename'));
  await keep(file, 1, { files });
  return files;
}
