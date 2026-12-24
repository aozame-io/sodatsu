/** もう変わらない答えの控え。途中で止まっても、次はここから続ける。 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

let count = 0;

/** key が前と同じなら控えを返し、違えば読んで控える。key が null のものは、まだ変わるので控えない */
export async function cached<T>(file: string, key: string | null, read: () => Promise<T>): Promise<T> {
  if (key === null) return read();
  try {
    const got = JSON.parse(await readFile(file, 'utf8')) as { key: string; value: T };
    if (got.key === key) return got.value;
  } catch {
    // 無いか、壊れている
  }
  const value = await read();
  await mkdir(dirname(file), { recursive: true });
  // 書いている途中で止まると、半分のファイルが残る
  count += 1;
  const next = `${file}.${process.pid}.${count}`;
  await writeFile(next, JSON.stringify({ key, value }));
  await rename(next, file);
  return value;
}
