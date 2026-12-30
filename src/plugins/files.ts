import { FolderIcon } from '@najimu/icons/preact';

import type { FileChangeData, TreeFileData } from '../data/types.ts';
import { percent, sum } from '../math.ts';
import { definePlugin, type Panel } from '../plugin.ts';
import { categoryNames, categoryOf, isCounted } from '../rules.ts';
import {
  bytesText,
  heaviest,
  kilo,
  momentText,
  moments,
  type Total,
  totalOf,
  foldersOf,
  weightUnit,
} from './fileParts.ts';
import { codeSizeTable, filesTable } from './fileTables.ts';
import { languageOf } from './languages.ts';
import { perRepo } from './shared.ts';

type File = TreeFileData & { category: string; counted: boolean; language: string };
type Moment = { at: number; by: Record<string, Total> };
type Data = {
  files: File[];
  /** クローンが無ければ、行は数えられない */
  counted: boolean;
  names: string[];
  /** 古い順。履歴が無ければ空 */
  past: Moment[];
  changes: readonly FileChangeData[] | null;
  limits: { lines: number; bytes: number };
};

const LIMITS = { lines: 500, bytes: 1_000_000 };
const MOST = 15;

/** 中身が同じファイルの組。空のものは除く */
const copiesOf = (files: readonly File[]): File[][] =>
  [...Map.groupBy(files, ({ blob }) => blob).values()]
    .filter(([first, ...rest]) => first !== undefined && first.bytes > 0 && rest.length > 0)
    .toSorted((a, b) => wasted(b) - wasted(a));
const wasted = (same: readonly File[]): number => (same[0]?.bytes ?? 0) * (same.length - 1);

const tooLong = ({ files, limits }: Data): File[] =>
  heaviest(
    files.filter(({ counted, lines }) => counted && (lines ?? 0) > limits.lines),
    ({ lines }) => lines ?? 0,
  );
const tooHeavy = ({ files, limits }: Data): File[] =>
  heaviest(
    files.filter(({ bytes }) => bytes > limits.bytes),
    ({ bytes }) => bytes,
  );

const across = (by: Moment['by'], of: keyof Total): number =>
  sum(Object.values(by).map((total) => total[of]));

function growth({ past, names }: Data, tz: number): Panel[] {
  const [first, last] = [past[0], past.at(-1)];
  if (first === undefined || last === undefined || past.length < 2) return [];
  const label = (at: number): string => momentText(at, first.at, last.at, tz);
  const shown = names.filter((name) => past.some(({ by }) => (by[name]?.lines ?? 0) > 0));
  const [unit, size] = weightUnit(past.map(({ by }) => across(by, 'bytes')));
  return [
    {
      type: 'stacked',
      title: '行の増え方',
      unit: '行',
      // 色で見分けられるのは 8 つまで
      series: shown.slice(0, 8),
      points: past.map(({ at, by }) => ({
        label: label(at),
        values: shown.slice(0, 8).map((name) => by[name]?.lines ?? 0),
      })),
    },
    {
      type: 'line',
      title: 'ファイルの数の推移',
      unit: '個',
      points: past.map(({ at, by }) => ({ label: label(at), value: across(by, 'files') })),
    },
    {
      type: 'line',
      title: '全部のファイルの大きさの推移',
      unit,
      points: past.map(({ at, by }) => ({ label: label(at), value: size(across(by, 'bytes')) })),
    },
  ];
}

function stats(data: Data, branch: string): Panel[] {
  const { files, counted, limits } = data;
  const total = totalOf(files);
  const code = totalOf(files.filter((file) => file.counted));
  const copies = copiesOf(files);
  const long = tooLong(data).length;
  return [
    {
      type: 'stat',
      label: 'ファイル',
      value: total.files,
      unit: '個',
      hint: `${branch} にある全部。合わせて ${bytesText(total.bytes)}`,
    },
    ...(counted
      ? [
          {
            type: 'stat' as const,
            label: '行',
            value: code.lines,
            unit: '行',
            hint: '生成物などの、数えない種類は除く',
          },
          {
            type: 'stat' as const,
            label: '長いファイル',
            value: long,
            unit: '個',
            hint: `${limits.lines.toLocaleString('ja-JP')} 行を越えるもの。生成物などは除く`,
          },
        ]
      : []),
    {
      type: 'stat',
      label: '重いファイル',
      value: tooHeavy(data).length,
      unit: '個',
      hint: `${bytesText(limits.bytes)} を越えるもの。画像なども入る`,
    },
    {
      type: 'stat',
      label: '中身が同じファイル',
      value: sum(copies.map((same) => same.length - 1)),
      unit: '個',
      hint: `1 つを残した数。合わせて ${bytesText(sum(copies.map(wasted)))}。わざと写しているものも入る`,
    },
  ];
}

export const files = definePlugin<Data>({
  name: 'files',
  title: 'ファイルの大きさ',
  icon: FolderIcon,
  group: '量と大きさ',
  follows: 'all',
  lead: 'いまの既定ブランチにあるファイル。大きいことが、悪いとは限らない。',
  async collect({ repo, period }) {
    const { categories, data, options } = repo;
    const names = categoryNames(categories);
    const found = await data.files();
    const history = await data.fileHistory();
    const start = history?.since ?? null;
    const times = start === null ? [] : moments(start, period.now);
    const trees = (await history?.treesAt(times)) ?? [];
    return {
      files: found.map((file) => {
        const category = categoryOf(file.path, categories);
        return {
          ...file,
          category,
          counted: isCounted(category, categories),
          language: languageOf(file.path),
        };
      }),
      counted: options.clone !== undefined,
      names: names.filter((name) => isCounted(name, categories)),
      past: times.map((at, i) => {
        const groups = Map.groupBy(trees[i] ?? [], ({ path }) => categoryOf(path, categories));
        return { at, by: Object.fromEntries([...groups].map(([k, mine]) => [k, totalOf(mine)])) };
      }),
      changes: history?.changes ?? null,
      limits: { ...LIMITS, ...options.fileLimits },
    };
  },
  panels(data, { repo, period }) {
    const { files: all, counted } = data;
    if (all.length === 0) return [];
    const weight = ({ lines, bytes }: File): number => (counted ? (lines ?? 0) : bytes);
    const amount = (own: readonly File[]): number => sum(own.map(weight));
    const own = all.filter((file) => file.counted);
    const whole = amount(own);
    const shareOf = (mine: readonly File[]): number | null => percent(amount(mine), whole);
    const languages = [...Map.groupBy(own, ({ language }) => language)]
      .map(([label, mine]) => ({ label, value: counted ? amount(mine) : kilo(amount(mine)) }))
      .filter(({ value }) => value > 0)
      .toSorted((a, b) => b.value - a.value);
    const long = heaviest(own, ({ lines }) => lines ?? 0);
    const copies = copiesOf(all);
    const folders = foldersOf(own, weight);
    return [
      ...stats(data, repo.branch),
      {
        type: 'bars',
        horizontal: true,
        title: '言語ごとの大きさ',
        unit: counted ? '行' : 'KB',
        points: languages.slice(0, 12),
      },
      {
        type: 'table',
        title: 'フォルダごとの大きさ',
        head: ['フォルダ', 'ファイル', ...(counted ? ['行'] : []), 'KB', '割合（%）'],
        rows: folders.slice(0, MOST).map(({ folder, files: mine }) => {
          const { lines, bytes } = totalOf(mine);
          const inner = folders.some(
            (row) => row.folder !== folder && row.folder.startsWith(folder),
          );
          const name = folder === '' ? '（いちばん上）' : `${folder}${inner ? '（直下だけ）' : ''}`;
          return [name, mine.length, ...(counted ? [lines] : []), kilo(bytes), shareOf(mine)];
        }),
      },
      ...growth(data, period.tz),
      ...(counted
        ? [
            {
              type: 'table' as const,
              title: '行の多いファイル',
              head: ['ファイル', '種類', '行'],
              rows: long.slice(0, MOST).map(({ path, category, lines }) => [path, category, lines]),
            },
          ]
        : [
            {
              type: 'text' as const,
              text: '行数と増え方は、手元のクローンから数える。設定の clone か --clone で渡すと出る。',
            },
          ]),
      {
        type: 'table',
        title: '重いファイル',
        head: ['ファイル', '種類', 'KB'],
        folded: true,
        rows: heaviest(all, ({ bytes }) => bytes)
          .slice(0, MOST)
          .map(({ path, category, bytes }) => [path, category, kilo(bytes)]),
      },
      ...(copies.length === 0
        ? []
        : [
            {
              type: 'table' as const,
              title: '中身が同じファイル',
              head: ['ファイル', '同じもの（個）', '1 つの KB'],
              folded: true as const,
              rows: copies
                .slice(0, MOST)
                .map((same) => [
                  `${same[0]?.path ?? ''} など`,
                  same.length,
                  kilo(same[0]?.bytes ?? 0),
                ]),
            },
          ]),
      ...(counted && data.past.length === 0
        ? [
            {
              type: 'text' as const,
              text: '手元のクローンに履歴が全部は無いので、増え方は出していない。GitHub Actions なら、checkout に fetch-depth: 0 を付ける。',
            },
          ]
        : []),
    ];
  },
  tables: ({ files: all, changes, past }, { repo }) => [
    ...(all.length === 0 ? [] : [filesTable(all, changes, repo)]),
    ...(past.length === 0 ? [] : [codeSizeTable(past)]),
  ],
  overview: (all) => [
    perRepo(
      'いまのファイル',
      ['ファイル', 'KB', '行', '長いファイル', '重いファイル'],
      all,
      (data) => {
        const known = data.every(({ counted }) => counted);
        const own = data.flatMap((d) => d.files).filter(({ counted }) => counted);
        return [
          sum(data.map((d) => d.files.length)),
          kilo(totalOf(data.flatMap((d) => d.files)).bytes),
          known ? totalOf(own).lines : null,
          known ? sum(data.map((d) => tooLong(d).length)) : null,
          sum(data.map((d) => tooHeavy(d).length)),
        ];
      },
    ),
  ],
});
