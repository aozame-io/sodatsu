/** レポートを、Cloudflare Workers にそのまま出せるフォルダにする。出すのは、使う人が wrangler でする。 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { UsageError } from '../errors.ts';
import { rec } from '../json.ts';
import type { Report } from '../report.ts';
import { write } from '../write.ts';
import type { Access, Settings } from './state.ts';

export type LiveConfig = {
  /** Worker の名前。省くと sodatsu */
  name?: string;
  /** 内側向けのときに要る、Cloudflare Access の設定。無いと、出しても誰にも見せない */
  access?: Access;
  /** wrangler.jsonc に足すもの（routes など）。sodatsu が決めるものは、上書きできない */
  wrangler?: Readonly<Record<string, unknown>>;
};

/** この日の動きに合わせて Worker を作ってある */
const COMPATIBLE = '2026-12-01';
const SITE = 'site';
const NOTICE =
  '/*! sodatsu と、Hono（MIT License, Copyright (c) 2021 - present, Yusuke Wada and Hono contributors）を含む */\n';

async function make(): Promise<string> {
  const { outputs } = await Bun.build({
    entrypoints: [fileURLToPath(new URL('../live/worker.ts', import.meta.url))],
    minify: true,
  });
  const [script] = outputs;
  if (script === undefined) throw new Error('Worker を固められなかった');
  return script.text();
}
const read = (path: string): Promise<string> => readFile(new URL(path, import.meta.url), 'utf8');
/**
 * 配るものには固めて入れてあり、このリポジトリで動かすときは、その場で固める。
 * 配るものの中で、このファイルは cli.js か lib/ の下のどちらかに入る
 */
async function workerText(): Promise<string> {
  const text = await read('./live/worker.js')
    .catch(() => read('../live/worker.js'))
    .catch(make);
  return `${NOTICE}${text}`;
}

export function check({ name, access }: LiveConfig): void {
  if (name !== undefined && !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u.test(name))
    throw new UsageError('live の name は、小文字の英数字と - で、63 文字までにする');
  // 鍵を読みに行く先になるので、ほかの場所を指せないようにする
  if (access !== undefined && !/^[a-z0-9-]+$/iu.test(access.team))
    throw new UsageError(
      'live の access の team は、<チーム>.cloudflareaccess.com の <チーム> だけを書く',
    );
  if (access?.aud === '') throw new UsageError('live の access の aud が空');
}

export function wranglerOf(settings: Settings, { name, wrangler = {} }: LiveConfig) {
  return {
    compatibility_date: COMPATIBLE,
    preview_urls: false,
    ...wrangler,
    name: name ?? 'sodatsu',
    main: 'worker.js',
    assets: {
      directory: SITE,
      binding: 'ASSETS',
      // 内側向けは、レポートのファイルも、Access を通った人かを確かめてから渡す
      run_worker_first: settings.audience !== 'public',
    },
    triggers: { crons: ['* * * * *'] },
    durable_objects: { bindings: [{ name: 'LIVE', class_name: 'Live' }] },
    exports: { Live: { type: 'durable-object', storage: 'sqlite' } },
    vars: { ...rec(wrangler['vars']), SETTINGS: settings },
    secrets: { required: ['GITHUB_TOKEN'] },
  };
}

/** `site/`（レポート）、`worker.js`、`wrangler.jsonc` を書く。ほかのファイルには触らない */
export async function writeLive(report: Report, out: string, config: LiveConfig): Promise<void> {
  check(config);
  const settings: Settings = {
    audience: report.audience,
    repos: report.pages.flatMap(({ repo }) => repo ?? []),
    report: report.period.now,
    access: config.access ?? null,
  };
  await mkdir(out, { recursive: true });
  await write({ ...report, live: true }, join(out, SITE));
  await writeFile(join(out, 'worker.js'), await workerText());
  await writeFile(
    join(out, 'wrangler.jsonc'),
    `// sodatsu build --live が書いた。作るたびに書き直すので、足したいものは設定の live.wrangler に書く\n${JSON.stringify(wranglerOf(settings, config), null, 2)}\n`,
  );
}
