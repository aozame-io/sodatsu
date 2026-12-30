/** ロックファイルから、実際に入る版を読む。同じリポジトリの中のものは除く。 */
import type { Installed, Tool } from '../data/packages.ts';
import { type Json, rec, str } from '../json.ts';

const parsed = (text: string): Json => {
  try {
    return rec(JSON.parse(text));
  } catch {
    return {};
  }
};
const of =
  (tool: Tool) =>
  (name = '', version = ''): Installed => ({ tool, name, version });
const npm = of('npm');

/** 「@a/b@1.0.0」を、名前と版に分ける */
const split = (text: string): Installed => {
  const at = text.indexOf('@', 1);
  return at === -1 ? npm(text) : npm(text.slice(0, at), text.slice(at + 1));
};

function yarn(text: string): Installed[] {
  return text.split(/\n(?=\S)/u).flatMap((block) => {
    const head = /^"?([^\n]*?)"?:\n/u.exec(block)?.[1] ?? '';
    const version = /^ {2}version:? "?([^"\n]+)"?$/mu.exec(block)?.[1];
    if (version === undefined || head === '__metadata' || head.includes('@workspace:')) return [];
    const first = head.split(/"?, "?/u)[0] ?? '';
    // 別の名前で入れたもの（"x@npm:本当の名前@^1"）は、本当の名前にする
    const real = /@npm:((?:@[^/@]+\/)?[^@/]+)@/u.exec(first)?.[1];
    return [npm(real ?? split(first).name, version)];
  });
}
const pnpm = (text: string): Installed[] => {
  const body = /^packages:\n(.*?)(?=^\S|(?![\s\S]))/msu.exec(text)?.[1] ?? '';
  return [...body.matchAll(/^ {2}(\S.*):$/gmu)].map(([, key = '']) =>
    split(key.replaceAll(/^['"]?\/?|['"]$/gu, '').replace(/\(.*$/u, '')),
  );
};
/** [[package]] が並ぶ TOML */
const blocks =
  (tool: Tool, wanted: (block: string) => boolean) =>
  (text: string): Installed[] =>
    text
      .split(/^\[\[package\]\]$/mu)
      .slice(1)
      .filter(wanted)
      .map((block) =>
        of(tool)(/^name = "([^"]+)"/mu.exec(block)?.[1], /^version = "([^"]+)"/mu.exec(block)?.[1]),
      );

const LOCKS: Readonly<Record<string, (text: string) => Installed[]>> = {
  'package-lock.json': (text) =>
    Object.entries(rec(parsed(text)['packages'])).flatMap(([path, value]) => {
      const one = rec(value);
      if (!path.includes('node_modules/') || one['link'] === true) return [];
      const name = path.slice(path.lastIndexOf('node_modules/') + 'node_modules/'.length);
      return [npm(str(one, 'name') || name, str(one, 'version'))];
    }),
  // "名前": ["名前@版", …] の行。同じリポジトリのものは、版の所が workspace: になる
  'bun.lock': (text) =>
    [...text.matchAll(/^ {4}"[^"]+": \["([^"]+)"/gmu)]
      .map(([, one = '']) => split(one))
      .filter(({ version }) => !version.startsWith('workspace:')),
  'yarn.lock': yarn,
  'pnpm-lock.yaml': pnpm,
  'Cargo.lock': blocks('Cargo', (block) => /^source = /mu.test(block)),
  'go.sum': (text) =>
    [...text.matchAll(/^(\S+) v(\S+)(?<!\/go\.mod) /gmu)].map(([, name, version]) =>
      of('Go')(name, version),
    ),
  'poetry.lock': blocks('Python', () => true),
  'uv.lock': blocks('Python', (block) => !/^source = \{ (?:editable|virtual)/mu.test(block)),
};
const nameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1);
export const isLockName = (name: string): boolean => Object.hasOwn(LOCKS, name);
export const readLock = (path: string, text: string): Installed[] =>
  LOCKS[nameOf(path)]?.(text) ?? [];

/**
 * 弱点を調べるための、入る版。go.sum には、使わない古い版も残るので、go.mod のほうを読む。
 * requirements.txt は、版を決めて書いたものだけが分かる
 */
export function pinnedIn(path: string, text: string): Installed[] {
  const name = nameOf(path);
  if (name === 'go.sum') return [];
  if (name === 'go.mod')
    return [
      ...text
        .replaceAll(/^(?:replace|exclude|retract)\s*\([^)]*\)/gmu, '')
        .matchAll(/^(?:require)?\s+(\S+\.\S+) v(\S+)/gmu),
    ].map(([, own, version]) => of('Go')(own, version));
  if (/^requirements[\w.-]*\.txt$/u.test(name))
    return [...text.matchAll(/^([A-Za-z\d][\w.-]*)(?:\[[^\]]*\])?==([\w.!+-]+)/gmu)].map(
      ([, own = '', version]) => of('Python')(own.toLowerCase(), version),
    );
  return readLock(path, text);
}
