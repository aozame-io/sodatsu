import { expect, test } from 'bun:test';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { buildSize } from '../src/index.ts';
import { countLock, isManifest, readManifest } from '../src/plugins/manifests.ts';
import { ago } from './fakeGitHub.ts';
import { run, stat } from './run.ts';
import { temp } from './temp.ts';

const names = (path: string, text: string): string[] =>
  readManifest(path, text).found.map(({ name, range, use }) => `${name} ${range} ${use}`);

test('道具ごとのファイルから、直接使うパッケージだけを取り出す', () => {
  expect(
    names(
      'Cargo.toml',
      [
        '[package]\nname = "x"\nversion = "0.1.0"',
        '[dependencies]\nserde = { version = "1", features = ["derive"] }\nanyhow = "1.0"',
        'own = { path = "../own" }\nshared.workspace = true',
        '[dependencies.tokio]\nversion = "1.2"',
        '[dev-dependencies]\ninsta = "1"',
      ].join('\n'),
    ),
  ).toEqual(['serde 1 本番', 'anyhow 1.0 本番', 'tokio 1.2 本番', 'insta 1 開発']);
  expect(
    names(
      'go.mod',
      'module x\n\nrequire github.com/a/b v1.0.0\n\nrequire (\n\tgithub.com/c/d v2.0.0\n\tgithub.com/e/f v0.1.0 // indirect\n)\n',
    ),
  ).toEqual(['github.com/c/d v2.0.0 本番', 'github.com/a/b v1.0.0 本番']);
  expect(
    names(
      'pyproject.toml',
      '[project]\ndependencies = [\n  "Requests[socks]>=2.0",\n  "rich",\n]\n[dependency-groups]\ndev = ["pytest>=8"]\n[tool.poetry.dependencies]\npython = "^3.12"\nhttpx = "^0.27"\n',
    ),
  ).toEqual(['requests >=2.0 本番', 'rich  本番', 'pytest >=8 開発', 'httpx ^0.27 本番']);
  expect(names('requirements-dev.txt', '# 印\n-r base.txt\nflask==3.0 # 注\n')).toEqual([
    'flask ==3.0 開発',
  ]);
  expect(names('package.json', '壊れている')).toEqual([]);
  expect(isManifest('tests/fixtures/app/package.json')).toBe(false);
});

test('ロックファイルから、入るパッケージを数える。リポジトリの中のものは除く', () => {
  const bun =
    '{\n  "packages": {\n    "a": ["a@1.0.0", "", {}, "sha"],\n\n    "own": ["own@workspace:packages/own"],\n  }\n}';
  expect(countLock('bun.lock', bun)).toBe(1);
  const npm = { packages: { '': {}, 'node_modules/a': {}, 'node_modules/own': { link: true } } };
  expect(countLock('package-lock.json', JSON.stringify(npm))).toBe(1);
  const pnpm =
    "lockfileVersion: '9.0'\n\npackages:\n\n  a@1.0.0:\n    resolution: {}\n\n  '@b/c@2.0.0':\n    resolution: {}\n\nsnapshots:\n\n  a@1.0.0: {}\n";
  expect(countLock('pnpm-lock.yaml', pnpm)).toBe(2);
  const yarn =
    '__metadata:\n  version: 8\n\n"a@npm:^1.0.0":\n  version: 1.0.0\n\n"own@workspace:.":\n  version: 0\n';
  expect(countLock('yarn.lock', yarn)).toBe(1);
  const cargo = '[[package]]\nname = "x"\n\n[[package]]\nname = "serde"\nsource = "registry"\n';
  expect(countLock('Cargo.lock', cargo)).toBe(1);
  expect(countLock('go.sum', 'a v1.0.0 h1:x=\na v1.0.0/go.mod h1:y=\n')).toBe(1);
});

test('成果物は既定ブランチのものだけを、名前ごとに並べる。手元のビルドも量る', async () => {
  const folder = join(await temp(), 'dist');
  await mkdir(join(folder, 'js'), { recursive: true });
  await writeFile(join(folder, 'js/app.js'), 'a'.repeat(5000));
  const one = (id: number, name: string, size: number, branch = 'main') => ({
    id,
    name,
    size_in_bytes: size,
    created_at: ago(100 - id * 30),
    workflow_run: { id, head_branch: branch },
  });
  const { report } = await run(
    {
      'acme/web': {
        pulls: [{ title: '✨ a', opened: 200, merged: 5 }],
        artifacts: [
          one(3, 'dist-0a1b2c3d', 3000),
          one(2, 'dist-1a1b2c3d', 2000),
          one(1, 'dist-1a1b2c3d', 9000, 'work'),
        ],
      },
    },
    { repos: [{ repo: 'acme/web', builds: { folder } }], plugins: [buildSize] },
  );
  expect(report.failures).toEqual([]);
  const [page] = report.pages;
  expect(stat(page, 'ビルドした物')).toBe('5 KB');
  const rows = (page?.sections[0]?.panels ?? []).flatMap((p) => (p.type === 'table' ? p.rows : []));
  expect(rows[0]?.slice(0, 2)).toEqual(['js/app.js', 5]);
  expect(rows[1]?.slice(0, 4)).toEqual(['dist-…', 3, 50, 2]);
});
