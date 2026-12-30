/** 手元のクローンから、ファイルの大きさと行数、中身、変えた記録を読む。 */
import { spawn } from 'node:child_process';

import { command } from '../run.ts';
import type { FileChangeData, TreeFileData } from './types.ts';

const BIG = 512 * 1024 * 1024;

const git = async (clone: string, args: readonly string[]): Promise<string> => {
  const { stdout } = await command('git', ['-C', clone, ...args], { maxBuffer: BIG });
  return stdout;
};

/** 履歴が途中までしか無いクローン。古い行が、いま入ったように見えてしまう */
export async function isShallow(clone: string): Promise<boolean> {
  const answer = await git(clone, ['rev-parse', '--is-shallow-repository']);
  return answer.trim() === 'true';
}

/** ファイルごとの行数。文字でないものと、空のものは入らない */
async function linesIn(clone: string, at: string): Promise<Map<string, number>> {
  // 1 行も無いと、git grep は 1 で終わる
  const text = await git(clone, ['grep', '-I', '-c', '-z', '', at, '--', ':/']).catch(
    (error: unknown) => {
      if (error instanceof Error && 'code' in error && error.code === 1) return '';
      throw error;
    },
  );
  const rows = [...text.matchAll(/([^\0]+)\0(\d+)\n/gu)];
  return new Map(rows.map(([, name = '', count]) => [name.slice(at.length + 1), Number(count)]));
}

/** ある版にある、全部のファイル。サブモジュールは中身が無いので入れない */
export async function treeIn(clone: string, at = 'HEAD'): Promise<TreeFileData[]> {
  const [listed, lines] = await Promise.all([
    git(clone, ['ls-tree', '-r', '-l', '-z', '--full-tree', at]),
    linesIn(clone, at),
  ]);
  return listed.split('\0').flatMap((row): TreeFileData[] => {
    const found = /^\d+ blob (\w+) +(\d+)\t(.*)$/su.exec(row);
    if (found === null) return [];
    const [, blob = '', size, path = ''] = found;
    const bytes = Number(size);
    return [{ path, bytes, lines: lines.get(path) ?? (bytes === 0 ? 0 : null), blob }];
  });
}

/** 名前で中身を読む。順番は入力と同じ */
export async function blobsIn(clone: string, blobs: readonly string[]): Promise<string[]> {
  if (blobs.length === 0) return [];
  const child = spawn('git', ['-C', clone, 'cat-file', '--batch'], {
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  const parts: Buffer[] = [];
  child.stdout.on('data', (part: Buffer) => {
    parts.push(part);
  });
  const done = new Promise<number | null>((resolve, reject) => {
    child.on('close', resolve).on('error', reject);
  });
  child.stdin.end(blobs.map((blob) => `${blob}\n`).join(''));
  if ((await done) !== 0) throw new Error('git cat-file が失敗した');
  const all = Buffer.concat(parts);
  let from = 0;
  return blobs.map(() => {
    // 「<名前> blob <大きさ>」の行の後に、中身と改行が続く
    const start = all.indexOf(10, from) + 1;
    const size = Number(/ blob (\d+)$/u.exec(all.toString('utf8', from, start - 1))?.[1]);
    if (Number.isNaN(size)) throw new Error('クローンに無い中身がある');
    from = start + size + 1;
    return all.toString('utf8', start, start + size);
  });
}

export type Landed = { sha: string; at: number };

/**
 * 既定ブランチに入った変更ごとの、変えたファイル。新しい順。PR の途中の書き直しは入らない。
 * 名前が変わったファイルは、いまの名前で書く
 */
export async function changesIn(
  clone: string,
): Promise<{ landed: Landed[]; changes: FileChangeData[] }> {
  const text = await git(clone, [
    'log',
    '--first-parent',
    '-m',
    '--numstat',
    '-M',
    '-z',
    '--no-ext-diff',
    '--format=commit %ct %H',
    'HEAD',
  ]);
  const landed: Landed[] = [];
  const changes: FileChangeData[] = [];
  /** 前の名前から、いまの名前 */
  const now = new Map<string, string>();
  const tokens = text.split('\0');
  // oxlint-disable-next-line no-restricted-syntax -- 名前が変わった行は、続く 2 つも一緒に読む
  for (let i = 0; i < tokens.length; i += 1) {
    const token = (tokens[i] ?? '').replace(/^\n/u, '');
    const head = /^commit (\d+) (\w+)$/u.exec(token);
    if (head !== null) {
      landed.push({ at: Number(head[1]) * 1000, sha: head[2] ?? '' });
      continue;
    }
    const [added, removed, ...rest] = token.split('\t');
    const commit = landed.at(-1);
    if (commit === undefined || added === undefined || removed === undefined) continue;
    let path = rest.join('\t');
    if (path === '') {
      const [from = '', to = ''] = [tokens[i + 1], tokens[i + 2]];
      i += 2;
      path = now.get(to) ?? to;
      now.set(from, path);
      // これより前に同じ名前だったものは、別のファイル
      now.delete(to);
    } else path = now.get(path) ?? path;
    changes.push({
      at: commit.at,
      path,
      additions: added === '-' ? null : Number(added),
      deletions: removed === '-' ? null : Number(removed),
    });
  }
  return { landed, changes };
}
