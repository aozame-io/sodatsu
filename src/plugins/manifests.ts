/** 依存パッケージを書いたファイルを読む。どれも、書いてある名前と版だけを取り出す。 */
import { rec } from '../json.ts';

type Use = '本番' | '開発' | 'そのほか';
export type Dependency = { name: string; range: string; use: Use };

const parsed = (text: string): unknown => {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
};

/** 同じリポジトリの中のパッケージと、手元のファイルは、外への依存ではない */
const LOCAL = /^(?:workspace|file|link|portal):/u;
function packageJson(text: string): Dependency[] {
  const all = rec(parsed(text));
  const from = (key: string, use: Use): Dependency[] =>
    Object.entries(rec(all[key])).flatMap(([name, range]) =>
      typeof range === 'string' && !LOCAL.test(range) ? [{ name, range, use }] : [],
    );
  const own = [...from('dependencies', '本番'), ...from('optionalDependencies', 'そのほか')];
  const dev = from('devDependencies', '開発');
  // peer は、使う側に入れてもらうもの。開発用にも書くのがふつうなので、先に書いたほうを取る
  const listed = [...own, ...dev, ...from('peerDependencies', 'そのほか')];
  return listed.filter(({ name }, i) => listed.findIndex((one) => one.name === name) === i);
}

/** TOML の節ごとの行。複数行にまたがる値は読まない */
function sections(text: string): { name: string; lines: string[] }[] {
  const found: { name: string; lines: string[] }[] = [{ name: '', lines: [] }];
  text.split(/\r?\n/u).forEach((line) => {
    const head = /^\s*\[+([^\]]+)\]+/u.exec(line)?.[1];
    if (head === undefined) found.at(-1)?.lines.push(line);
    else found.push({ name: head.trim(), lines: [] });
  });
  return found;
}
const versionIn = (value: string): string => /version\s*=\s*"([^"]*)"/u.exec(value)?.[1] ?? '';
function cargo(text: string): Dependency[] {
  return sections(text).flatMap(({ name: section, lines }) => {
    const found =
      /^(?:target\..+\.|workspace\.)?(dependencies|dev-dependencies|build-dependencies)(?:\.(.+))?$/u.exec(
        section,
      );
    if (found === null) return [];
    const use: Use = found[1] === 'dependencies' ? '本番' : '開発';
    const single = found[2];
    // [dependencies.serde] の形
    if (single !== undefined) {
      const body = lines.join('\n');
      return /^\s*path\s*=/mu.test(body)
        ? []
        : [{ name: single.replaceAll('"', ''), range: versionIn(body), use }];
    }
    return lines.flatMap((line): Dependency[] => {
      const row = /^\s*"?([\w-]+)"?(\.workspace)?\s*=\s*(.+)$/u.exec(line);
      const [, name, shared, value = ''] = row ?? [];
      if (name === undefined || shared !== undefined) return [];
      // workspace = true は、いちばん上の Cargo.toml で数える
      if (/\b(?:path|workspace)\s*=/u.test(value)) return [];
      return [{ name, range: /^"([^"]*)"/u.exec(value)?.[1] ?? versionIn(value), use }];
    });
  });
}
function goMod(text: string): Dependency[] {
  const block = /^require\s*\(([^)]*)\)/gmu;
  const lines = [
    ...[...text.matchAll(block)].flatMap(([, body = '']) => body.split('\n')),
    ...[...text.matchAll(/^require\s+([^(\s].*)$/gmu)].map(([, body = '']) => body),
  ];
  return lines.flatMap((line): Dependency[] => {
    const [, name, range, note = ''] = /^\s*(\S+)\s+(v\S+)(.*)$/u.exec(line) ?? [];
    // indirect は、依存の依存
    if (name === undefined || range === undefined || note.includes('// indirect')) return [];
    return [{ name, range, use: '本番' }];
  });
}
const REQUIREMENT =
  /^\s*([A-Za-z\d][\w.-]*)(?:\[[^\]]*\])?\s*((?:[=<>!~]=?|===).*?)?\s*(?:[;#].*)?$/u;
const requirement = (line: string, use: Use): Dependency[] => {
  const [, name, range = ''] = REQUIREMENT.exec(line) ?? [];
  return name === undefined ? [] : [{ name: name.toLowerCase(), range: range.trim(), use }];
};
const requirements = (text: string, path: string): Dependency[] =>
  text
    .split(/\r?\n/u)
    .flatMap((line) => requirement(line, /dev|test|lint|doc/iu.test(path) ? '開発' : '本番'));
/** PEP 621 の `dependencies = [...]` と、Poetry の節 */
function pyproject(text: string): Dependency[] {
  return sections(text).flatMap(({ name, lines }) => {
    const body = lines.join('\n');
    const quoted = (inner: string, use: Use): Dependency[] =>
      [...inner.matchAll(/"([^"]+)"|'([^']+)'/gu)].flatMap(([, a, b]) =>
        requirement(a ?? b ?? '', use),
      );
    if (name === 'project') {
      // [extra] の括弧で切れないように、行の頭の ] か、同じ行の終わりまでを見る
      const inner = /^dependencies\s*=\s*\[(.*?)\]\s*$/msu.exec(body)?.[1] ?? '';
      return quoted(inner, '本番');
    }
    if (name === 'dependency-groups' || name === 'project.optional-dependencies')
      return quoted(body, name === 'dependency-groups' ? '開発' : 'そのほか');
    const poetry = /^tool\.poetry\.(?:group\.([^.]+)\.|(dev)-)?dependencies$/u.exec(name);
    if (poetry === null) return [];
    const use: Use = (poetry[1] ?? poetry[2]) === undefined ? '本番' : '開発';
    return lines.flatMap((line): Dependency[] => {
      const [, own, value = ''] = /^\s*"?([\w.-]+)"?\s*=\s*(.+)$/u.exec(line) ?? [];
      if (own === undefined || own === 'python' || /\bpath\s*=/u.test(value)) return [];
      return [{ name: own.toLowerCase(), range: /"([^"]*)"/u.exec(value)?.[1] ?? '', use }];
    });
  });
}

type Read = (text: string, path: string) => Dependency[];
const READERS: readonly (readonly [name: RegExp, tool: string, read: Read])[] = [
  [/^package\.json$/u, 'npm', packageJson],
  [/^Cargo\.toml$/u, 'Cargo', cargo],
  [/^go\.mod$/u, 'Go', goMod],
  [/^pyproject\.toml$/u, 'Python', pyproject],
  [/^requirements[\w.-]*\.txt$/u, 'Python', requirements],
];

const count = (text: string, line: RegExp): number => [...text.matchAll(line)].length;
/** 依存の依存まで入れた、入るパッケージの数 */
const LOCKS: Readonly<Record<string, (text: string) => number>> = {
  'package-lock.json': (text) =>
    Object.entries(rec(rec(parsed(text))['packages'])).filter(
      ([path, one]) => path.includes('node_modules/') && rec(one)['link'] !== true,
    ).length,
  // "名前": ["名前@版", …] の行。同じリポジトリのものは、版の所が workspace: になる
  'bun.lock': (text) => count(text, /^ {4}"[^"]+": \["(?![^"]*@workspace:)/gmu),
  'yarn.lock': (text) =>
    count(text, /^\S.*:$/gmu) - count(text, /^(?:__metadata:|\S.*@workspace:.*:)$/gmu),
  'pnpm-lock.yaml': (text) =>
    count(/^packages:\n(.*?)(?=^\S|(?![\s\S]))/msu.exec(text)?.[1] ?? '', /^ {2}\S.*:$/gmu),
  'Cargo.lock': (text) => count(text, /^source = /gmu),
  'go.sum': (text) => count(text, /^\S+ v\S+(?<!\/go\.mod) /gmu),
  'poetry.lock': (text) => count(text, /^\[\[package\]\]/gmu),
  'uv.lock': (text) => count(text, /^source = \{ (?!editable|virtual)/gmu),
};

const nameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1);
/** 入れたものの写しや、試験に使う作り物は見ない */
const FOREIGN = /(?:^|\/)(?:node_modules|vendor|dist|fixtures?|__fixtures__|testdata)\//u;

export const isManifest = (path: string): boolean =>
  !FOREIGN.test(path) && READERS.some(([name]) => name.test(nameOf(path)));
export const isLock = (path: string): boolean =>
  !FOREIGN.test(path) && Object.hasOwn(LOCKS, nameOf(path));

export function readManifest(path: string, text: string): { tool: string; found: Dependency[] } {
  const [, tool, read] = READERS.find(([name]) => name.test(nameOf(path))) ?? [];
  return { tool: tool ?? '', found: read?.(text, path) ?? [] };
}
export const countLock = (path: string, text: string): number => LOCKS[nameOf(path)]?.(text) ?? 0;
