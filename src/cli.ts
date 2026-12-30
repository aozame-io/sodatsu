#!/usr/bin/env node
import { access } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

import { build } from './build.ts';
import { exportData, HEAVY } from './data/export.ts';
import { type Dataset, DATASETS } from './data/types.ts';
import { UsageError } from './errors.ts';
import { rec } from './json.ts';
import { check, writeLive } from './live/write.ts';
import { type BuildOptions, type Config, open } from './open.ts';
import { checkSites, ping, record } from './ping.ts';
import { EXTRA, standard } from './plugins/index.ts';
import { write } from './write.ts';

const HELP = `使い方: sodatsu build [オプション]   レポートを作る
        sodatsu data [オプション]    取ったデータを、そのままファイルに書き出す
        sodatsu ping [オプション]    設定の sites を 1 回ずつ確かめて、結果をファイルに足す

  --config <ファイル>   設定。省くと sodatsu.config.ts（.mjs、.js）を探す
  --repo <owner/name>   見るリポジトリ。何回でも書ける。設定の repos より優先する
  --out <フォルダ>      書き出す先（既定 sodatsu-report。data なら sodatsu-data）。
                        ping なら結果を足すファイル（既定は設定の files の uptime）
  --clone <フォルダ>    手元のクローン。行数を数える。見るリポジトリが 1 つのときだけ
  --cache <フォルダ>    閉じた PR の控え（既定 .sodatsu-cache）
  --wait                GitHub の API の回数が尽きたら、戻るまで待って続ける（最長 1 時間ほど）
  --live                build: 見るだけのページを、Cloudflare Workers に出せる形で書く（既定 sodatsu-live）
  --internal            内側で見るレポートにする（設定の audience: 'internal' と同じ）
  --with <名前,…>       build: 最初は出さない指標（${EXTRA.join('、')}）を足す。all なら全部
                        data: 省くと読まないもの（${HEAVY.join('、')}）も読む
  --without <名前,…>    build: 指標を外す。data: 読まない
                        build の名前: ${standard({ with: 'all' })
                          .map(({ name }) => name)
                          .join('、')}
                        data の名前: ${Object.keys(DATASETS).join('、')}

設定も --repo も無ければ、GITHUB_REPOSITORY（GitHub Actions が入れる）を見る。
GitHub は gh で読む。gh が無ければ GH_TOKEN か GITHUB_TOKEN を使う。
ping は GitHub を読まない。サイトが落ちていても、記録できれば 0 で終わる。
終了コード: 0 書けた、1 書けたが、落ちたプラグインか、取れなかったデータがある、2 書かずに止まった。`;

async function configFile(given: string | undefined): Promise<string | undefined> {
  if (given !== undefined) return resolve(given);
  const files = ['sodatsu.config.ts', 'sodatsu.config.mjs', 'sodatsu.config.js'].map((name) =>
    resolve(name),
  );
  const found = await Promise.all(
    files.map((file) =>
      access(file).then(
        () => true,
        () => false,
      ),
    ),
  );
  return files.find((_, i) => found[i] === true);
}

async function load(file: string | undefined): Promise<Partial<Config>> {
  if (file === undefined) return {};
  const loaded = rec({ ...(await import(pathToFileURL(file).href)) })['default'];
  if (typeof loaded !== 'object' || loaded === null)
    throw new UsageError(`${file} が、設定を export default していない`);
  return loaded;
}

const split = (given = ''): string[] =>
  given
    .split(',')
    .map((name) => name.trim())
    .filter((name) => name !== '');

const isDataset = (name: string): name is Dataset => Object.hasOwn(DATASETS, name);
function datasets(option: string, given?: string): Dataset[] {
  const names = split(given);
  const wrong = names.find((name) => !isDataset(name));
  if (wrong !== undefined)
    throw new UsageError(
      `${option} の「${wrong}」という種類は無い。あるもの: ${Object.keys(DATASETS).join('、')}`,
    );
  return names.filter(isDataset);
}

async function data(
  config: Config,
  options: BuildOptions,
  out: string,
  skip: Dataset[],
): Promise<number> {
  const { repos, at } = await open(config, options);
  let complete = true;
  // oxlint-disable-next-line no-restricted-syntax -- 1 つずつ書き出し、API の回数の上限に当たったら、そこで止める
  for (const [i, repo] of repos.entries()) {
    // oxlint-disable-next-line no-await-in-loop -- 上と同じ
    const { manifest, limited } = await exportData(repo.data, out, { skip });
    // 公開の CI のログに出ることがあるので、名前ではなく順番で書く
    console.error(`${i + 1} 番目のリポジトリ`);
    Object.entries(manifest.data).forEach(([name, got]) => {
      const label = isDataset(name) ? DATASETS[name] : name;
      const gaps = got.gaps.map(({ text }) => `（${text}）`).join('');
      console.error(`  ${label}: ${got.rows === null ? '書いていない' : `${got.rows} 件`}${gaps}`);
    });
    complete &&= manifest.complete;
    if (limited !== null)
      throw new UsageError(
        `API の回数の上限に当たったので、途中までで止めた。${at(limited)} に戻る。読んだ分は控えてあるので、同じコマンドで続きから読める`,
      );
  }
  // 1 つでも途中で止まれば、読み終えたリポジトリの一覧も残し、次に読み直さない
  await Promise.all(repos.map((repo) => repo.data.finish()));
  if (skip.length > 0)
    console.error(`読まなかった: ${skip.map((name) => DATASETS[name]).join('、')}`);
  console.error(`${out} に書いた`);
  return complete ? 0 : 1;
}

async function pings(repos: Config['repos'], out: string | undefined): Promise<number> {
  const watched = repos.flatMap((repo) =>
    typeof repo === 'string' || (repo.sites ?? []).length === 0 ? [] : [repo],
  );
  if (watched.length === 0) throw new UsageError('設定の sites に、確かめるサイトを書いていない');
  if (out !== undefined && watched.length > 1)
    throw new UsageError(
      '--out は、sites を書いたリポジトリが 1 つのときだけ。複数なら files の uptime に書く',
    );
  const files = watched.map(({ files: from }) =>
    resolve(out ?? from?.uptime ?? 'sodatsu-uptime.jsonl'),
  );
  if (new Set(files).size < files.length)
    throw new UsageError(
      '同じファイルに、2 つのリポジトリの記録を書こうとしている。files の uptime で分ける',
    );
  watched.forEach(({ sites = [] }) => checkSites(sites));
  await Promise.all(
    watched.map(async ({ sites = [] }, i) => {
      const rows = await ping(sites);
      await record(files[i] ?? '', rows);
      // 公開の CI のログに出ることがあるので、名前と URL は書かない
      console.error(
        `${rows.length} 個を確かめた。落ちているもの ${rows.filter(({ ok }) => !ok).length} 個`,
      );
    }),
  );
  return 0;
}

async function main(): Promise<number> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      config: { type: 'string' },
      repo: { type: 'string', multiple: true },
      out: { type: 'string' },
      with: { type: 'string' },
      without: { type: 'string' },
      wait: { type: 'boolean', default: false },
      clone: { type: 'string' },
      cache: { type: 'string', default: '.sodatsu-cache' },
      internal: { type: 'boolean', default: false },
      live: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  if (values.help) {
    process.stdout.write(`${HELP}\n`);
    return 0;
  }
  const command = positionals.join(' ');
  if (!['build', 'data', 'ping'].includes(command)) {
    console.error(HELP);
    return 2;
  }
  const config = await load(await configFile(values.config));
  if (command === 'ping') return pings(config.repos ?? [], values.out);
  const env = process.env['GITHUB_REPOSITORY'];
  let repos = values.repo ?? config.repos ?? (env === undefined ? [] : [env]);
  if (values.clone !== undefined) {
    const [only] = repos;
    if (only === undefined || repos.length > 1)
      throw new UsageError(
        '--clone は、見るリポジトリが 1 つのときだけ。複数なら設定の clone に書く',
      );
    repos = [
      { ...(typeof only === 'string' ? { repo: only } : only), clone: resolve(values.clone) },
    ];
  }
  const whole: Config = { ...config, repos, ...(values.internal ? { audience: 'internal' } : {}) };
  const options = { cache: resolve(values.cache), wait: values.wait };
  const folder = values.live ? 'sodatsu-live' : 'sodatsu-report';
  const out = resolve(values.out ?? (command === 'data' ? 'sodatsu-data' : folder));
  if (command === 'data') {
    const extra = datasets('--with', values.with);
    const skip = [
      ...HEAVY.filter((name) => !extra.includes(name)),
      ...datasets('--without', values.without),
    ];
    return data(whole, options, out, skip);
  }
  const picked = values.with !== undefined || values.without !== undefined;
  if (picked && config.plugins !== undefined)
    throw new UsageError(
      '設定に plugins があるので、--with と --without は使えない。standard({ with: […] }) に書く',
    );
  const plugins = standard({
    with: values.with === 'all' ? 'all' : split(values.with),
    without: split(values.without),
  });
  // 書き間違いは、長い読み込みの前に伝える
  if (values.live) check(whole.live ?? {});
  const report = await build(picked ? { ...whole, plugins } : whole, options);
  const names = values.live ? [] : await write(report, out);
  if (values.live) await writeLive(report, out, whole.live ?? {});
  report.failures.forEach(({ plugin, error }) => console.error(`${plugin} が落ちた: ${error}`));
  if (report.dropped.length > 0)
    console.error(`publish に無いので出さなかった: ${report.dropped.join('、')}`);
  if (values.live) {
    console.error(`${out} に書いた。そこで bunx wrangler dev で試し、bunx wrangler deploy で出す`);
    if (report.audience === 'internal' && whole.live?.access === undefined)
      console.error('live.access が無いので、出しても誰にも見せない。README の「配信する」を見る');
  } else console.error(`${names.length} 個のファイルを ${out} に書いた（index.html を開く）`);
  return report.failures.length > 0 ? 1 : 0;
}

try {
  process.exitCode = await main();
} catch (error) {
  console.error(error instanceof UsageError ? error.message : error);
  process.exitCode = 2;
}
