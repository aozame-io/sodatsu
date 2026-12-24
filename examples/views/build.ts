/**
 * 見せ方の試作を 1 枚の HTML にする。
 * bun examples/views/build.ts <owner/name> [出力先] [--ci ci.yml] [--rows 控え.json]
 *
 * PR の題名が入るので、非公開リポジトリのものは公開しない。
 */
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { connect } from '../../src/github/client.ts';
import { openRepo } from '../../src/github/repo.ts';
import { type Rows, rowsOf } from './rows.ts';
import { readView } from './view.ts';

const here = (path: string): string => fileURLToPath(new URL(path, import.meta.url));
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    ci: { type: 'string' },
    view: { type: 'string', default: here('view.json') },
    /** 読んだ行の控え。あれば GitHub を読まない */
    rows: { type: 'string' },
    tz: { type: 'string', default: '9' },
  },
});
const [name, out = 'sodatsu-views.html'] = positionals;
if (name === undefined) throw new Error('使い方: bun examples/views/build.ts <owner/name> [出力先]');

async function read(repo: string): Promise<Rows> {
  const opened = await openRepo(
    await connect(),
    { repo, ...(values.ci === undefined ? {} : { ci: values.ci }) },
    { since: null, maxPulls: 5000, cache: '.sodatsu-cache' },
  );
  return rowsOf(opened, Date.now(), Number(values.tz));
}

const kept =
  values.rows === undefined ? null : await readFile(values.rows, 'utf8').catch(() => null);
const rows = kept === null ? await read(name) : (JSON.parse(kept) as Rows);
if (kept === null && values.rows !== undefined) await writeFile(values.rows, JSON.stringify(rows));
const view = readView(JSON.parse(await readFile(values.view, 'utf8')));

const built = await Bun.build({
  entrypoints: [here('app.tsx')],
  target: 'browser',
  minify: true,
  define: { 'process.env.NODE_ENV': '"production"' },
});
const script = await built.outputs.find((file) => file.path.endsWith('.js'))?.text();
if (script === undefined) throw new Error('画面のプログラムを作れなかった');
const styles = await readFile(fileURLToPath(import.meta.resolve('@soroe/ui/styles.css')), 'utf8');
const own = await readFile(here('app.css'), 'utf8');
// </script> で終わらせないように、< を書き換える
const json = (value: unknown): string => JSON.stringify(value).replaceAll('<', '\\u003c');

await writeFile(
  out,
  `<!DOCTYPE html>
<html lang="ja"><head><meta charset="utf-8"><title>開発レポートの見せ方 4 案</title>
<meta name="claude:search" content="1 つの GitHub リポジトリの開発の数字を、4 通りの見せ方で触って比べる試作。めくるカード、時間の流れ、散布図での絞り込み、自分で組むボードがある。開発ダッシュボード、エンジニアリングの指標。">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Geist:wght@400;600&amp;family=Noto+Sans+JP:wght@400;600&amp;display=swap">
<style>${styles}</style><style>${own}</style></head>
<body><div id="app"></div><script type="application/json" id="data">${json({ rows, view })}</script>
<script type="module">${script.replaceAll('</script', '<\\/script')}</script></body></html>
`,
);
console.error(`${out} に書いた（PR ${rows.pulls.length} 本）`);
