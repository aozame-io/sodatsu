/** もう変わらない答えの控え。途中で止まっても、次はここから続ける。 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { promisify } from 'node:util';
import { gunzip, gzip } from 'node:zlib';

let count = 0;
const [pack, unpack] = [promisify(gzip), promisify(gunzip)];

/** key が前と同じなら控えを返す。無いか、違うか、壊れていれば undefined。file が .gz で終われば縮めてある */
export async function recall<T>(file: string, key: string): Promise<T | undefined> {
  try {
    const bytes = await readFile(file);
    const text = (file.endsWith('.gz') ? await unpack(bytes) : bytes).toString('utf8');
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- 下の save が、同じ key で書いたもの
    const got = JSON.parse(text) as { key: string; value: T };
    return got.key === key ? got.value : undefined;
  } catch {
    return undefined;
  }
}

export async function save(file: string, key: string, value: unknown): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  // 書いている途中で止まると、半分のファイルが残る
  count += 1;
  const next = `${file}.${process.pid}.${count}`;
  const text = JSON.stringify({ key, value });
  await writeFile(next, file.endsWith('.gz') ? await pack(text) : text);
  await rename(next, file);
}

/** key が前と同じなら控えを返し、違えば読んで控える。key が null のものは、まだ変わるので控えない */
export async function cached<T>(
  file: string,
  key: string | null,
  read: () => Promise<T>,
): Promise<T> {
  if (key === null) return read();
  const had = await recall<T>(file, key);
  if (had !== undefined) return had;
  const value = await read();
  await save(file, key, value);
  return value;
}
