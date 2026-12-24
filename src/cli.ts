#!/usr/bin/env node
import { access } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

import { build, type Config, UsageError } from './build.ts';
import { rec } from './json.ts';
import { write } from './write.ts';

const HELP = `使い方: sodatsu build [オプション]

  --config <ファイル>   設定。省くと sodatsu.config.ts（.mjs、.js）を探す
  --repo <owner/name>   見るリポジトリ。何回でも書ける。設定の repos より優先する
  --out <フォルダ>      書き出す先（既定 sodatsu-report）
  --clone <フォルダ>    手元のクローン。行数を数える。見るリポジトリが 1 つのときだけ
  --cache <フォルダ>    閉じた PR の控え（既定 .sodatsu-cache）
  --internal            内側で見るレポートにする（設定の audience: 'internal' と同じ）

設定も --repo も無ければ、GITHUB_REPOSITORY（GitHub Actions が入れる）を見る。
GitHub は gh で読む。gh が無ければ GH_TOKEN か GITHUB_TOKEN を使う。
終了コード: 0 書けた、1 書けたが落ちたプラグインがある、2 書かずに止まった。`;

async function configFile(given: string | undefined): Promise<string | undefined> {
  if (given !== undefined) return resolve(given);
  for (const name of ['sodatsu.config.ts', 'sodatsu.config.mjs', 'sodatsu.config.js']) {
    const file = resolve(name);
    if (
      await access(file).then(
        () => true,
        () => false,
      )
    )
      return file;
  }
  return undefined;
}

async function load(file: string | undefined): Promise<Partial<Config>> {
  if (file === undefined) return {};
  const loaded = rec({ ...(await import(pathToFileURL(file).href)) })['default'];
  if (typeof loaded !== 'object' || loaded === null)
    throw new UsageError(`${file} が、設定を export default していない`);
  return loaded as Config;
}

async function main(): Promise<number> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      config: { type: 'string' },
      repo: { type: 'string', multiple: true },
      out: { type: 'string', default: 'sodatsu-report' },
      clone: { type: 'string' },
      cache: { type: 'string', default: '.sodatsu-cache' },
      internal: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  if (values.help) {
    console.log(HELP);
    return 0;
  }
  if (positionals.join(' ') !== 'build') {
    console.error(HELP);
    return 2;
  }
  const config = await load(await configFile(values.config));
  const env = process.env['GITHUB_REPOSITORY'];
  let repos = values.repo ?? config.repos ?? (env === undefined ? [] : [env]);
  if (values.clone !== undefined) {
    const [only] = repos;
    if (only === undefined || repos.length > 1)
      throw new UsageError('--clone は、見るリポジトリが 1 つのときだけ。複数なら設定の clone に書く');
    repos = [{ ...(typeof only === 'string' ? { repo: only } : only), clone: resolve(values.clone) }];
  }
  const report = await build(
    { ...config, repos, ...(values.internal ? { audience: 'internal' } : {}) },
    { cache: resolve(values.cache) },
  );
  const out = resolve(values.out);
  const names = await write(report, out);
  for (const { plugin, error } of report.failures) console.error(`${plugin} が落ちた: ${error}`);
  if (report.dropped.length > 0)
    console.error(`publish に無いので出さなかった: ${report.dropped.join('、')}`);
  console.error(`${names.length} 個のファイルを ${out} に書いた（index.html を開く）`);
  return report.failures.length > 0 ? 1 : 0;
}

try {
  process.exitCode = await main();
} catch (error) {
  console.error(error instanceof UsageError ? error.message : error);
  process.exitCode = 2;
}
