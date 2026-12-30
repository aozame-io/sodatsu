/** レポートをフォルダに書き出す。 */
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';

import { UsageError } from './errors.ts';
import { rec } from './json.ts';
import { digest } from './render/digest.ts';
import { html } from './render/html.ts';
import { markdown } from './render/markdown.ts';
import type { Page, Report } from './report.ts';
import { stamp } from './time.ts';

const SUMMARY = 'summary.json';

/**
 * 前に書き出した分を消す。内側のレポートのページが残ったフォルダに公開のレポートを書くと、混ざったまま配られる。
 * 自分が書いたと分かるもののほかは消さず、知らないファイルがあれば止まる。
 */
async function clear(out: string): Promise<void> {
  const found = await readdir(out);
  if (found.length === 0) return;
  const before = await readFile(join(out, SUMMARY), 'utf8').then(
    (text) => rec(JSON.parse(text) as unknown),
    () => rec(null),
  );
  const files = Array.isArray(before['files']) ? before['files'].map(String) : [];
  const mine = before['tool'] === 'sodatsu' ? files.filter((name) => name === basename(name)) : [];
  if (found.some((name) => !mine.includes(name)))
    throw new UsageError(
      `${out} に、sodatsu が書いたのではないファイルがある。空のフォルダを指定する`,
    );
  await Promise.all(mine.map((name) => rm(join(out, name), { force: true })));
}

/** summary.json に書く形。Preact の部品は JSON にならないので、題名だけにする */
const plain = (page: Page) => ({
  repo: page.repo,
  findings: page.findings,
  notes: page.notes,
  lack: page.lack,
  sections: page.sections.map(({ plugin, title, failed, panels }) => ({
    plugin,
    title,
    failed,
    panels: panels.map((p) => (p.type === 'html' ? { type: p.type, title: p.title } : p)),
  })),
});

const fileOf = (page: Page): string => `${(page.repo ?? '').replace('/', '--')}.html`;

/** 書いたファイルの名前を返す */
export async function write(report: Report, out: string): Promise<string[]> {
  await mkdir(out, { recursive: true });
  await clear(out);
  const { overview, pages, period } = report;
  const top = overview ?? pages[0];
  if (top === undefined) throw new UsageError('書き出すページが無い');
  const written = new Map<string, string>();
  const links = {
    home: 'index.html',
    repos:
      overview === null ? [] : pages.map((page) => ({ name: page.repo ?? '', href: fileOf(page) })),
  };
  written.set('index.html', await html(report, top, links));
  const own = overview === null ? [] : pages;
  const made = await Promise.all(own.map((page) => html(report, page, links)));
  own.forEach((page, i) => {
    written.set(fileOf(page), made[i] ?? '');
  });
  const all = overview === null ? pages : [overview, ...pages];
  written.set('report.md', all.map((page) => markdown(report, page)).join('\n'));
  written.set('digest.txt', digest(report, top));
  const names = [...written.keys(), SUMMARY];
  const summary = {
    tool: 'sodatsu',
    files: names,
    audience: report.audience,
    asOf: stamp(period.now, period.tz),
    overview: overview === null ? null : plain(overview),
    repos: pages.map(plain),
  };
  written.set(SUMMARY, `${JSON.stringify(summary, null, 2)}\n`);
  await Promise.all([...written].map(([name, text]) => writeFile(join(out, name), text)));
  return names;
}
