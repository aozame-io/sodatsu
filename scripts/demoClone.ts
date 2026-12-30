/** 見本のための、作り物のクローン。git fast-import に渡すので、何十回の変更でも一瞬でできる。 */
import { spawn } from 'node:child_process';

import { command } from '../src/run.ts';

const DAY = 86_400_000;

/** 前から順に育つファイル。every 日ごとに、grow 行ずつ増える */
const FILES: readonly (readonly [path: string, from: number, every: number, grow: number])[] = [
  ['src/index.ts', 0, 2, 6],
  ['src/cart/cart.ts', 1, 1, 38],
  ['src/cart/price.ts', 2, 3, 22],
  ['src/search/search.ts', 4, 2, 45],
  ['src/search/words.ts', 5, 9, 60],
  ['src/pay/pay.ts', 9, 2, 30],
  ['src/ui/table.tsx', 3, 4, 40],
  ['src/ui/button.tsx', 0, 14, 25],
  ['src/ui/theme.css', 0, 6, 20],
  ['tests/cart.test.ts', 2, 2, 34],
  ['tests/search.test.ts', 6, 3, 40],
  ['docs/guide.md', 1, 5, 24],
  ['README.md', 0, 7, 12],
  ['scripts/seed.py', 8, 10, 35],
];
/** 日ごとに足す依存パッケージ */
const PACKAGES = ['preact', 'valibot', 'hono', 'vite', 'vitest', 'typescript', 'msw', 'zod'];
const DEV = new Set(['vite', 'vitest', 'typescript', 'msw']);

const manifest = (day: number): string => {
  const have = PACKAGES.slice(0, 2 + Math.floor(day / 4));
  const of = (dev: boolean): Record<string, string> =>
    Object.fromEntries(
      have.filter((name) => DEV.has(name) === dev).map((name) => [name, '^1.0.0']),
    );
  return `${JSON.stringify({ name: 'shop', dependencies: of(false), devDependencies: of(true) }, null, 2)}\n`;
};
/** 入る版。msw は、弱点のある cookie を連れてくる */
const lock = (day: number): string => {
  const have = PACKAGES.slice(0, 2 + Math.floor(day / 4)).map((name) => [name, '1.0.0']);
  const all = day < 24 ? have : [...have, ['cookie', '0.4.2']];
  const rows = all.map(([name, version]) => `    "${name}": ["${name}@${version}", "", {}, ""],`);
  return `{\n  "lockfileVersion": 1,\n  "packages": {\n${rows.join('\n\n')}\n  }\n}\n`;
};
const lines = (path: string, count: number): string =>
  Array.from({ length: count }, (_, i) => `// ${path} の ${i + 1} 行目\n`).join('');
const blob = (path: string, text: string): string =>
  `M 100644 inline ${path}\ndata ${Buffer.byteLength(text)}\n${text}\n`;

/** dir に、days 日前から毎日 1 回ずつ変わったリポジトリを作る */
export async function demoClone(dir: string, now: number, days: number): Promise<void> {
  const commits = Array.from({ length: days }, (_, day) => {
    const at = Math.floor((now - (days - day) * DAY + DAY / 2) / 1000);
    const changed = FILES.filter(([, from, every]) => day >= from && (day - from) % every === 0);
    const message = `${day + 1} 日目`;
    return [
      `commit refs/heads/main\ncommitter demo <demo@example.com> ${at} +0000\n`,
      `data ${Buffer.byteLength(message)}\n${message}\n`,
      ...changed.map(([path, from, every, grow]) =>
        blob(path, lines(path, grow * ((day - from) / every + 1))),
      ),
      ...(day % 4 === 0 ? [blob('package.json', manifest(day)), blob('bun.lock', lock(day))] : []),
      '\n',
    ].join('');
  });
  await command('git', ['init', '-q', '-b', 'main', dir]);
  const git = spawn('git', ['-C', dir, 'fast-import', '--quiet'], {
    stdio: ['pipe', 'inherit', 'inherit'],
  });
  const done = new Promise<number | null>((resolve, reject) => {
    git.on('close', resolve).on('error', reject);
  });
  git.stdin.end(commits.join(''));
  if ((await done) !== 0) throw new Error('git fast-import が失敗した');
}
