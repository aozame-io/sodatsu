/** 試験で使うフォルダ。bunfig.toml が先に読み、全部の試験が終わったら消す */
import { afterAll } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const made: string[] = [];
afterAll(() => Promise.all(made.map((dir) => rm(dir, { recursive: true, force: true }))));

export async function temp(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'sodatsu-test-'));
  made.push(dir);
  return dir;
}
