/** CI が残したテスト結果とカバレッジを、GitHub の成果物か、手元のフォルダから集める。 */
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { ApiError, pool } from '../github/client.ts';
import { type Json, num, rec, str, time } from '../json.ts';
import { cached } from './cache.ts';
import { readable, readReports } from './reports.ts';
import type { Gap, MainCommitData, ResultData } from './types.ts';
import { unzip } from './zip.ts';

/** 読む成果物の数と、1 つの大きさ。trace や動画の入ったものは、とても大きい */
export const MOST = 200;
const HEAVY = 50 * 1024 * 1024;

type Report = (kind: Gap['kind'], text: string) => void;
type Read = Pick<ResultData, 'tests' | 'coverage'>;

const matches = (wanted: string | RegExp, name: string): boolean =>
  typeof wanted === 'string' ? wanted === name : name.search(wanted) >= 0;

/** GitHub の成果物。消える前に一度読めば控えに残るので、保存の期限が過ぎても使える */
export async function artifacts(
  rows: readonly Json[],
  wanted: string | RegExp,
  {
    cache,
    gap,
    download,
  }: { cache: string; gap: Report; download: (id: number) => Promise<Uint8Array> },
): Promise<ResultData[]> {
  const found = rows
    .filter((row) => matches(wanted, str(row, 'name')))
    .toSorted((a, b) => num(b, 'id') - num(a, 'id'));
  if (found.length === 0) gap('failed', '設定の results に合う成果物が無い');
  if (found.length > MOST) gap('limit', `成果物は、新しい方から ${MOST} 個だけ`);
  const lost = { gone: 0, heavy: 0, broken: 0, empty: 0 };
  const got = await pool(found.slice(0, MOST), 4, async (row): Promise<ResultData[]> => {
    const id = num(row, 'id');
    if (num(row, 'size_in_bytes') > HEAVY) {
      lost.heavy += 1;
      return [];
    }
    // テストが 1 万個を越えることもあるので縮める。控えがあれば、消えた成果物でも読める
    const read = await cached(join(cache, `result-${id}.json.gz`), '1', async (): Promise<Read> => {
      if (row['expired'] === true) throw new ApiError(410, '');
      return readReports(await unzip(await download(id), readable));
    }).catch((error: unknown) => {
      if (error instanceof ApiError && error.status !== 404 && error.status !== 410) throw error;
      lost[error instanceof ApiError ? 'gone' : 'broken'] += 1;
      return null;
    });
    if (read === null) return [];
    if (read.tests === null && read.coverage === null) {
      lost.empty += 1;
      return [];
    }
    const run = rec(row['workflow_run']);
    return [
      {
        source: str(row, 'name'),
        run: num(run, 'id') || null,
        sha: str(run, 'head_sha') || null,
        branch: str(run, 'head_branch') || null,
        fork: run['head_repository_id'] !== run['repository_id'],
        createdAt: time(row, 'created_at') ?? 0,
        ...read,
      },
    ];
  });
  if (lost.gone > 0) gap('limit', `成果物 ${lost.gone} 個は、保存の期限が過ぎて消えている`);
  if (lost.heavy > 0) gap('limit', `成果物 ${lost.heavy} 個は、50 MB を越えるので読んでいない`);
  if (lost.broken > 0) gap('failed', `成果物 ${lost.broken} 個は、開けなかった`);
  if (lost.empty > 0) gap('failed', `成果物 ${lost.empty} 個には、読める形のファイルが無い`);
  return got.flat();
}

/** フォルダの名前を時刻に。ファイルの名前に使えない `:` は、`-` でもよい（`2026-12-24T10-30-00Z`） */
export function timeOf(name: string): number | null {
  const found =
    /^(\d{4}-\d{2}-\d{2})(?:[T_ ](\d{2})[:-]?(\d{2})(?:[:-]?(\d{2}))?(Z|[+-]\d{2}:?\d{2})?)?$/u.exec(
      name,
    );
  if (found === null) return null;
  const [, day, hour = '00', minute = '00', second = '00', zone = 'Z'] = found;
  const at = Date.parse(
    `${day}T${hour}:${minute}:${second}${zone.replace(/^([+-]\d{2})(\d{2})$/u, '$1:$2')}`,
  );
  return Number.isNaN(at) ? null : at;
}

/** 手元のフォルダ。ほかの CI で作ったものや、GitHub から消えた後も残したいものを読む */
export async function folder(
  root: string,
  commits: () => Promise<MainCommitData[]>,
  gap: Report,
): Promise<ResultData[]> {
  const entries = await readdir(root, { withFileTypes: true });
  const dirs = entries.filter((entry) => entry.isDirectory());
  let unknown = 0;
  let empty = 0;
  const got = await pool(dirs, 4, async ({ name }): Promise<ResultData[]> => {
    const at = timeOf(name);
    const known = at === null && /^[\da-f]{7,64}$/u.test(name) ? await commits() : [];
    const commit = known.find(({ sha }) => sha.startsWith(name));
    const createdAt = at ?? commit?.committedAt ?? null;
    if (createdAt === null) {
      unknown += 1;
      return [];
    }
    const inside = await readdir(join(root, name), { recursive: true, withFileTypes: true });
    const files = await Promise.all(
      inside
        .filter((entry) => entry.isFile() && readable(entry.name))
        .map(async (entry) => ({
          name: entry.name,
          text: await readFile(join(entry.parentPath, entry.name), 'utf8'),
        })),
    );
    const read = readReports(files);
    if (read.tests === null && read.coverage === null) {
      empty += 1;
      return [];
    }
    return [
      {
        source: '',
        run: null,
        sha: commit?.sha ?? null,
        branch: null,
        fork: false,
        createdAt,
        ...read,
      },
    ];
  });
  if (unknown > 0)
    gap(
      'failed',
      `フォルダ ${unknown} 個は、名前が時刻でも、既定ブランチのコミットの sha でもない`,
    );
  if (empty > 0) gap('failed', `フォルダ ${empty} 個には、読める形のファイルが無い`);
  return got.flat();
}
