/** 依存パッケージを外に聞く 2 つの節が、一緒に使うもの。 */
import type { Installed } from '../data/packages.ts';
import { compareVersions, parseVersion } from '../data/versions.ts';
import type { Repo } from '../github/repo.ts';
import type { Panel } from '../plugin.ts';
import { pinnedIn } from './locks.ts';
import { type Dependency, isLock, isManifest, readManifest } from './manifests.ts';

type Direct = Pick<Dependency, 'name' | 'use'> & { tool: Installed['tool'] };
export type Packages = {
  /** 直接書いてあるもの。同じ名前は 1 つ */
  direct: Direct[];
  /** ロックファイルなどで、版が分かったもの。同じ版は 1 つ */
  installed: Installed[];
  /** 版が、公開の置き場のものではない（git から入れたものなど） */
  odd: number;
};

export const keyOf = ({ tool, name }: Pick<Installed, 'tool' | 'name'>): string =>
  `${tool} ${name}`;
const only = <T>(all: readonly T[], key: (one: T) => string): T[] => [
  ...new Map(all.map((one) => [key(one), one])).values(),
];

export async function readPackages({ data }: Repo): Promise<Packages> {
  const all = await data.files();
  const files = all.filter(({ path }) => isManifest(path) || isLock(path));
  const texts = await data.contents(files.map(({ blob }) => blob));
  const found = files.flatMap(({ path }, i) => pinnedIn(path, texts[i] ?? ''));
  const unique = only(found, (one) => `${keyOf(one)} ${one.version}`);
  const installed = unique.filter(
    ({ name, version }) => name !== '' && parseVersion(version) !== null,
  );
  const written = files.flatMap(({ path }, i) => {
    if (!isManifest(path)) return [];
    const { tool, found: own } = readManifest(path, texts[i] ?? '');
    return own.map(({ name, use }) => ({ tool, name, use }));
  });
  // 本番で 1 か所でも使っていれば、本番のものとする
  const order = written.toSorted((a, b) => Number(a.use === '本番') - Number(b.use === '本番'));
  return { direct: only(order, keyOf), installed, odd: unique.length - installed.length };
}

/** 名前ごとの、入っているうちでいちばん新しい版 */
export const newest = (installed: readonly Installed[]): Map<string, Installed> =>
  new Map(
    installed
      .toSorted((a, b) => compareVersions(a.version, b.version))
      .map((one) => [keyOf(one), one]),
  );

export const asks = ({ options, private: closed }: Repo): boolean =>
  options.checkPackages ?? !closed;
export const NOT_ASKED: Panel = {
  type: 'text',
  text: '調べていない。非公開リポジトリでは、社内だけのパッケージの名前も外へ送ることになるので、設定の checkPackages を true にしたときだけ調べる。',
};
export const UNKNOWN = '確かめられなかった';
