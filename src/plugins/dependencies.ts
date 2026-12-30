import { LayersIcon } from '@najimu/icons/preact';

import type { TreeFileData } from '../data/types.ts';
import { sum } from '../math.ts';
import { definePlugin, type Panel } from '../plugin.ts';
import { momentText, moments } from './fileParts.ts';
import { dependenciesTable } from './fileTables.ts';
import { countLock, type Dependency, isLock, isManifest, readManifest } from './manifests.ts';
import { perRepo } from './shared.ts';

type Listed = Dependency & { path: string; tool: string };
type Data = {
  listed: Listed[];
  manifests: string[];
  locks: { path: string; count: number }[];
  /** 古い順。履歴が無ければ空 */
  past: { at: number; own: number; installed: number }[];
  /** 数が多くて、読まなかったファイル */
  skipped: number;
};

/** 読む数の上限。クローンが無いと、1 つにつき 1 回 API を呼ぶ */
const MOST = 100;
const ROWS = 20;

const wanted = (files: readonly TreeFileData[]): TreeFileData[] =>
  files.filter(({ path }) => isManifest(path) || isLock(path)).slice(0, MOST);

const distinct = (listed: readonly Listed[]): number =>
  new Set(listed.map(({ tool, name }) => `${tool} ${name}`)).size;

/** 同じパッケージを、ファイルによって違う版で書いているもの */
const uneven = (listed: readonly Listed[]): Listed[][] =>
  [
    ...Map.groupBy(
      listed.filter(({ range }) => range !== ''),
      ({ tool, name }) => `${tool} ${name}`,
    ).values(),
  ]
    .filter((same) => new Set(same.map(({ range }) => range)).size > 1)
    .toSorted((a, b) => b.length - a.length);

export const dependencies = definePlugin<Data>({
  name: 'dependencies',
  title: '依存パッケージ',
  icon: LayersIcon,
  group: '量と大きさ',
  follows: 'all',
  lead: '数だけを見る。新しい版があるかは「古いパッケージ」に出る。',
  async collect({ repo, period }) {
    const { data } = repo;
    const history = await data.fileHistory();
    const start = history?.since ?? null;
    const times = start === null ? [] : moments(start, period.now);
    const all = await data.files();
    const now = wanted(all);
    const trees = ((await history?.treesAt(times)) ?? []).map(wanted);
    // 版が違っても中身が同じなら、読むのは 1 回
    const blobs = [...new Set([now, ...trees].flat().map(({ blob }) => blob))];
    const texts = await data.contents(blobs);
    const textOf = new Map(blobs.map((blob, i) => [blob, texts[i] ?? '']));
    const read = (files: readonly TreeFileData[]): Pick<Data, 'listed' | 'locks'> => ({
      listed: files
        .filter(({ path }) => isManifest(path))
        .flatMap(({ path, blob }) => {
          const { tool, found } = readManifest(path, textOf.get(blob) ?? '');
          return found.map((one) => ({ ...one, path, tool }));
        }),
      locks: files
        .filter(({ path }) => isLock(path))
        .map(({ path, blob }) => ({ path, count: countLock(path, textOf.get(blob) ?? '') })),
    });
    return {
      ...read(now),
      manifests: now.map(({ path }) => path).filter(isManifest),
      past: trees.map((files, i) => {
        const { listed, locks } = read(files);
        return {
          at: times[i] ?? 0,
          own: distinct(listed),
          installed: sum(locks.map(({ count }) => count)),
        };
      }),
      skipped: all.filter(({ path }) => isManifest(path) || isLock(path)).length - now.length,
    };
  },
  panels({ listed, manifests, locks, past, skipped }, { period }) {
    if (listed.length === 0 && locks.length === 0) return [];
    const of = (use: Listed['use']): number => distinct(listed.filter((one) => one.use === use));
    const installed = sum(locks.map(({ count }) => count));
    const mixed = uneven(listed);
    const [first, last] = [past[0]?.at ?? 0, past.at(-1)?.at ?? 0];
    const line = (title: string, value: (one: Data['past'][number]) => number): Panel[] =>
      past.length > 1 && past.some((one) => value(one) > 0)
        ? [
            {
              type: 'line',
              title,
              unit: '個',
              points: past.map((one) => ({
                label: momentText(one.at, first, last, period.tz),
                value: value(one),
              })),
            },
          ]
        : [];
    return [
      {
        type: 'stat',
        label: '直接使うパッケージ',
        value: distinct(listed),
        unit: '個',
        hint: `本番 ${of('本番')} 個、開発 ${of('開発')} 個。同じ名前は 1 つと数え、リポジトリの中のものは除く`,
      },
      ...(installed === 0
        ? []
        : [
            {
              type: 'stat' as const,
              label: '入るパッケージ',
              value: installed,
              unit: '個',
              hint: 'ロックファイルにある数。依存の依存と、版の違う同じものも入る',
            },
          ]),
      ...(manifests.length < 2
        ? []
        : [
            {
              type: 'stat' as const,
              label: '版がそろっていないパッケージ',
              value: mixed.length,
              unit: '個',
              hint: 'リポジトリの中のファイルによって、違う版を書いているもの',
            },
          ]),
      ...line('直接使うパッケージの推移', ({ own }) => own),
      ...line('入るパッケージの推移', (one) => one.installed),
      {
        type: 'table',
        title: 'パッケージを書いているファイル',
        head: ['ファイル', '種類', '本番', '開発', 'そのほか'],
        rows: [...Map.groupBy(listed, ({ path }) => path)]
          .toSorted(([, a], [, b]) => b.length - a.length)
          .slice(0, ROWS)
          .map(([path, mine]) => [
            path,
            mine[0]?.tool ?? '',
            ...(['本番', '開発', 'そのほか'] as const).map(
              (use) => mine.filter((one) => one.use === use).length,
            ),
          ]),
      },
      ...(mixed.length === 0
        ? []
        : [
            {
              type: 'table' as const,
              title: '版がそろっていないパッケージ',
              head: ['パッケージ', '版'],
              rows: mixed
                .slice(0, ROWS)
                .map((same) => [
                  same[0]?.name ?? '',
                  [...new Set(same.map(({ range }) => range))].join('、'),
                ]),
            },
          ]),
      ...(skipped > 0
        ? [
            {
              type: 'text' as const,
              text: `パッケージを書いたファイルが多いので、${skipped} 個は読んでいない。`,
            },
          ]
        : []),
    ];
  },
  tables: ({ listed }) => (listed.length === 0 ? [] : [dependenciesTable(listed)]),
  overview: (all) =>
    all.every(({ data }) => data.listed.length === 0 && data.locks.length === 0)
      ? []
      : [
          perRepo(
            'いまの依存パッケージ',
            ['直接使う', '入る（ロックファイル）', '版がそろっていない'],
            all,
            (data) => [
              distinct(data.flatMap(({ listed }) => listed)),
              sum(data.flatMap(({ locks }) => locks.map(({ count }) => count))),
              // リポジトリをまたいだ違いは、そろえるものとは限らないので、足すだけにする
              sum(data.map(({ listed }) => uneven(listed).length)),
            ],
          ),
        ],
});
