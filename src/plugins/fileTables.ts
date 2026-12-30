/** ファイルと成果物の節が、ボードに渡す表。 */
import type { Table } from '../bi/table.ts';
import type { Advisory } from '../data/packages.ts';
import type { FileChangeData, TreeFileData } from '../data/types.ts';
import { heaviest, kilo, type Total } from './fileParts.ts';
import type { Dependency } from './manifests.ts';

/** いちばん上のフォルダ */
const folderOf = (path: string): string =>
  path.includes('/') ? path.slice(0, path.indexOf('/') + 1) : '（いちばん上）';

export function filesTable(
  files: readonly (TreeFileData & { category: string; language: string })[],
  changes: readonly FileChangeData[] | null,
  repo: { name: string; branch: string },
): Table {
  const mine = Map.groupBy(changes ?? [], ({ path }) => path);
  return {
    id: 'files',
    title: 'ファイル',
    about: `いまの既定ブランチのファイル 1 つが 1 行。${changes === null ? '全部の履歴があるクローンが無いので、変わった回数と日は空。' : ''}`,
    link: 'url',
    columns: [
      { id: 'path', title: 'ファイル', type: 'text' },
      { id: 'folder', title: 'フォルダ', type: 'text' },
      { id: 'category', title: '種類', type: 'text' },
      { id: 'language', title: '言語', type: 'text' },
      { id: 'lines', title: '行', type: 'number', unit: '行' },
      { id: 'size', title: '大きさ', type: 'number', unit: 'KB' },
      { id: 'changes', title: '変わった回数', type: 'number', unit: '回' },
      { id: 'changed', title: '最後に変わった日', type: 'time' },
      { id: 'url', title: 'URL', type: 'text' },
    ],
    // 多すぎると、後ろから切られる
    rows: heaviest(files, ({ bytes }) => bytes).map(
      ({ path, category, language, lines, bytes }) => [
        path,
        folderOf(path),
        category,
        language,
        lines,
        kilo(bytes),
        changes === null ? null : (mine.get(path)?.length ?? 0),
        mine.get(path)?.[0]?.at ?? null,
        `https://github.com/${repo.name}/blob/${repo.branch}/${path.split('/').map(encodeURIComponent).join('/')}`,
      ],
    ),
  };
}

export const codeSizeTable = (
  past: readonly { at: number; by: Record<string, Total> }[],
): Table => ({
  id: 'code-size',
  title: 'コードの大きさの推移',
  about:
    'その時刻にあったファイルを、種類ごとに数えたもの。日をまたいで足すと、同じ行を何度も数える。',
  time: 'at',
  columns: [
    { id: 'at', title: '数えた日', type: 'time' },
    { id: 'category', title: '種類', type: 'text' },
    { id: 'files', title: 'ファイル', type: 'number', unit: '個' },
    { id: 'lines', title: '行', type: 'number', unit: '行' },
    { id: 'size', title: '大きさ', type: 'number', unit: 'KB' },
  ],
  rows: past.flatMap(({ at, by }) =>
    Object.entries(by).map(([category, { files, lines, bytes }]) => [
      at,
      category,
      files,
      lines,
      kilo(bytes),
    ]),
  ),
});

export const changesTable = (
  changes: readonly (FileChangeData & { category: string })[],
  whole: boolean,
): Table => ({
  id: 'file-changes',
  title: 'ファイルの変更',
  about: `既定ブランチに入った変更の、ファイル 1 つが 1 行。もう無いファイルも入る。${whole ? '' : '入った PR の分だけ。'}`,
  time: 'at',
  columns: [
    { id: 'at', title: '入った日', type: 'time' },
    { id: 'path', title: 'ファイル', type: 'text' },
    { id: 'folder', title: 'フォルダ', type: 'text' },
    { id: 'category', title: '種類', type: 'text' },
    { id: 'added', title: '足した行', type: 'number', unit: '行' },
    { id: 'removed', title: '消した行', type: 'number', unit: '行' },
  ],
  rows: changes.map(({ at, path, category, additions, deletions }) => [
    at,
    path,
    folderOf(path),
    category,
    additions,
    deletions,
  ]),
});

export const dependenciesTable = (
  listed: readonly (Dependency & { path: string; tool: string })[],
): Table => ({
  id: 'dependencies',
  title: '依存パッケージ',
  about:
    'いま、1 つのファイルに書いてあるパッケージ 1 つが 1 行。同じ名前が、いくつかのファイルにあることもある。',
  columns: [
    { id: 'name', title: 'パッケージ', type: 'text' },
    { id: 'tool', title: '道具', type: 'text' },
    { id: 'use', title: '使い道', type: 'text' },
    { id: 'range', title: '版', type: 'text' },
    { id: 'path', title: '書いているファイル', type: 'text' },
  ],
  rows: listed.map(({ name, tool, use, range, path }) => [name, tool, use, range, path]),
});

export const buildsTable = (
  all: readonly { at: number; from: string; name: string; bytes: number }[],
): Table => ({
  id: 'build-sizes',
  title: 'ビルドした物の大きさ',
  about:
    '既定ブランチの CI が残した成果物 1 つか、npm に出した版 1 つが 1 行。成果物は、GitHub が縮めた後の大きさ。',
  time: 'at',
  columns: [
    { id: 'at', title: 'できた日', type: 'time' },
    { id: 'from', title: '出どころ', type: 'text' },
    { id: 'name', title: '名前', type: 'text' },
    { id: 'size', title: '大きさ', type: 'number', unit: 'KB' },
  ],
  rows: all.map(({ at, from, name, bytes }) => [at, from, name, kilo(bytes)]),
});

export const packagesTable = (
  aged: readonly {
    name: string;
    tool: string;
    use: string;
    version: string;
    latest: string | null;
    gap: string | null;
    stopped: boolean;
  }[],
): Table => ({
  id: 'package-versions',
  title: 'パッケージの新しさ',
  about: '直接使うパッケージのうち、新しい版を調べられたもの 1 つが 1 行。',
  columns: [
    { id: 'name', title: 'パッケージ', type: 'text' },
    { id: 'tool', title: '道具', type: 'text' },
    { id: 'use', title: '使い道', type: 'text' },
    { id: 'version', title: 'いま', type: 'text' },
    { id: 'latest', title: '新しい版', type: 'text' },
    { id: 'gap', title: '違い', type: 'text' },
    { id: 'stopped', title: '非推奨', type: 'flag' },
  ],
  rows: aged.map(({ name, tool, use, version, latest, gap, stopped }) => [
    name,
    tool,
    use,
    version,
    latest,
    gap ?? '新しい',
    stopped,
  ]),
});

export const advisoriesTable = (
  found: readonly (Advisory & { direct: string | null })[],
): Table => ({
  id: 'advisories',
  title: 'パッケージの弱点',
  about: 'いま入っているパッケージの、公開されている弱点 1 つが 1 行。聞けなかったものは入らない。',
  link: 'url',
  columns: [
    { id: 'name', title: 'パッケージ', type: 'text' },
    { id: 'tool', title: '道具', type: 'text' },
    { id: 'version', title: 'いま', type: 'text' },
    { id: 'fixed', title: '直った版', type: 'text' },
    { id: 'level', title: '重さ', type: 'text' },
    { id: 'use', title: '使い道', type: 'text' },
    { id: 'summary', title: '中身', type: 'text' },
    { id: 'id', title: '番号', type: 'text' },
    { id: 'url', title: 'URL', type: 'text' },
  ],
  rows: found.map(({ installed, fixed, level, direct, summary, id }) => [
    installed.name,
    installed.tool,
    installed.version,
    fixed,
    level,
    direct ?? '間接',
    summary,
    id,
    `https://osv.dev/vulnerability/${encodeURIComponent(id)}`,
  ]),
});
