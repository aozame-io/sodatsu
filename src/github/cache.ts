/** GitHub から読んだ、もう変わらないものを、手元のファイルに控える。 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

/** 控えが無いか、壊れているか、形の版が違えば null */
export async function kept<T>(file: string, version: number): Promise<T | null> {
  try {
    const got = JSON.parse(await readFile(file, 'utf8')) as T & { version: number };
    return got.version === version ? got : null;
  } catch {
    return null;
  }
}

export async function keep(file: string, version: number, data: object): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, JSON.stringify({ version, ...data }));
}
