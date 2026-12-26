/** にせの GitHub でレポートを作り、中を見る */
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { build, type Config, type Page, type Panel } from '../src/index.ts';
import { fakeGitHub, type FakePull, type FakeRepo, NOW } from './fakeGitHub.ts';
import { temp } from './temp.ts';

export async function run(
  repos: Record<string, FakeRepo>,
  config: Partial<Config> = {},
  cache?: string,
) {
  const github = fakeGitHub(repos);
  const report = await build(
    { repos: Object.keys(repos), ...config },
    { api: github.api, now: NOW, cache: cache ?? (await temp()) },
  );
  return { report, calls: github.calls };
}
export const stat = (page: Page | undefined, label: string) => {
  const panels = (page?.sections ?? []).flatMap((section) => [...section.panels]);
  const found = panels.find((p) => p.type === 'stat' && p.label === label);
  return (found as Extract<Panel, { type: 'stat' }> | undefined)?.value;
};
export const contents = async (dir: string): Promise<string> => {
  const files = await readdir(dir);
  const texts = await Promise.all(files.map((name) => readFile(join(dir, name), 'utf8')));
  return texts.join('\n');
};

const pulls: FakePull[] = [
  { title: '✨ 足す', opened: 40, merged: 38, main: 'success', body: 'Closes #100' },
  { title: '🐛 直す', opened: 30, merged: 29, ci: ['failure', 'success'], main: 'success' },
  { title: '✨ 秘密の題名', opened: 20, merged: 14, main: 'failure' },
  { title: '📝 書く', opened: 2 },
];
export const web: FakeRepo = { pulls, releases: [13], issues: [{ number: 100, created: 41 }] };
