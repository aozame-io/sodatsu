/**
 * 公開するのと同じ tarball を空のプロジェクトに入れ、Bun で動くか確かめる（bun run test:package）。
 * GitHub の代わりに、にせの gh を PATH に置く。
 */
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { $ } from 'bun';

const root = resolve(import.meta.dir, '..');
const dir = await mkdtemp(join(tmpdir(), 'sodatsu-package-'));
try {
  await $`bun pm pack --destination ${dir}`.cwd(root).quiet();
  const [tarball] = await Array.fromAsync(new Bun.Glob('*.tgz').scan(dir));
  if (tarball === undefined) throw new Error('tarball が無い');
  const project = join(dir, 'project');
  const bin = join(dir, 'bin');
  await mkdir(project);
  await mkdir(bin);
  await Bun.write(join(project, 'package.json'), '{ "private": true, "type": "module" }');
  await $`bun add ${join(dir, tarball)}`.cwd(project).quiet();
  await Bun.write(
    join(bin, 'gh.mjs'),
    `import { fakeGitHub } from ${JSON.stringify(join(root, 'tests/fakeGitHub.ts'))};
const { api } = fakeGitHub({ 'acme/web': { pulls: [{ title: '✨ 足す', opened: 5, merged: 3 }] } });
const [command, , path] = process.argv.slice(2);
const answer = async () => 'HTTP/2.0 200 OK\\r\\nX-Ratelimit-Remaining: 9\\r\\n\\r\\n' + JSON.stringify(await api(path));
console.log(command === 'api' ? await answer() : 'gh 0.0.0');
`,
  );
  await Bun.write(join(bin, 'gh'), `#!/bin/sh\nexec bun ${join(bin, 'gh.mjs')} "$@"\n`);
  await $`chmod +x ${join(bin, 'gh')}`;
  await Bun.write(
    join(project, 'sodatsu.config.ts'),
    `import { defineConfig, definePlugin, standard } from 'sodatsu';
import { FlagIcon } from 'sodatsu/icons';
import { Badge, h } from 'sodatsu/ui';

const count = definePlugin({
  name: 'count',
  icon: FlagIcon,
  collect: async ({ repo }) => (await repo.pulls()).length,
  panels: (value: number) => [
    { type: 'stat', label: '自作の本数', value },
    { type: 'html', title: '部品', node: h(Badge, { children: '自作の札' }) },
  ],
});
export default defineConfig({
  repos: ['acme/web'],
  plugins: [...standard({ without: ['outcome'] }), count],
  publish: ['count'],
});
`,
  );
  const env = { ...process.env, PATH: `${bin}:${process.env['PATH'] ?? ''}` };
  await $`bunx --bun --no-install sodatsu build --out report`.cwd(project).env(env);
  const html = await readFile(join(project, 'report/index.html'), 'utf8');
  if (
    !html.includes('自作の本数') ||
    !html.includes('najimu-stat') ||
    !/najimu-badge[^>]*>自作の札/u.test(html)
  )
    throw new Error('自作のパネルか、Najimu の部品が出ていない');
  if (!/<script type="module">.{10000}/su.test(html) || !/\.item\s*\{/u.test(html))
    throw new Error('触れる見せ方の、プログラムかスタイルが入っていない');
  // Cloudflare Workers に出す形。固めた Worker が、配るものに入っている
  await $`bunx --bun --no-install sodatsu build --live --out live`.cwd(project).env(env);
  const worker = await readFile(join(project, 'live/worker.js'), 'utf8');
  if (
    !/scheduled/u.test(worker) ||
    !(await Bun.file(join(project, 'live/site/index.html')).exists())
  )
    throw new Error('配信する形が欠けている');
  await $`bunx --bun --no-install sodatsu data --out data --with jobs`.cwd(project).env(env);
  // 記録のコマンドは、入れたものからも動く
  const seen =
    await $`echo '{"session_id":"s","hook_event_name":"PreToolUse"}' | bunx --bun --no-install sodatsu-ai-work hook --tool x && cat state/x-s.json`
      .cwd(project)
      .env({ ...env, AI_WORK_DIR: join(project, 'state') })
      .text();
  if (!seen.includes('"running":1')) throw new Error(`作業時間の記録が動かない: ${seen}`);
  const manifest = (await Bun.file(join(project, 'data/acme--web/manifest.json')).json()) as {
    complete: boolean;
    data: { pulls: { rows: number } };
  };
  const jobs = await readFile(join(project, 'data/acme--web/jobs.jsonl'), 'utf8');
  if (!manifest.complete || manifest.data.pulls.rows !== 1 || jobs === '')
    throw new Error(`データの書き出しが欠けている: ${JSON.stringify(manifest)}`);
  // docs/guide.md の「自分の指標を足す」を、書いてあるとおりに置いて動かす
  const guide = await readFile(join(root, 'docs/guide.md'), 'utf8');
  const files = [...guide.matchAll(/^```ts\n\/\/ (\S+)\n(.*?)^```$/gmsu)];
  if (files.length !== 2) throw new Error(`ガイドのファイルが 2 つでない: ${files.length}`);
  await Promise.all(files.map(([, name = '', code = '']) => Bun.write(join(project, name), code)));
  await $`bunx --bun --no-install sodatsu build --out guide`.cwd(project).env(env);
  const text = await readFile(join(project, 'guide/report.md'), 'utf8');
  if (!text.includes('## 大きすぎる PR')) throw new Error('ガイドの自作の指標が出ていない');
  process.stdout.write('公開する形で動いた\n');
} finally {
  await rm(dir, { recursive: true });
}
