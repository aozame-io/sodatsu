/** ラベルで分けて見る。 */
import { BookmarkIcon } from '@soroe/icons/preact';

import type { Pull } from '../github/pulls.ts';
import type { Plugin } from '../plugin.ts';
import { lines, mergedOf, mid, passes, ratio, wait } from './shared.ts';
import { ship } from './shipped.ts';

/** 分類の名前ごとに、ラベルと表示の名前。例: { 種類: { bug: '直し' } } */
export type LabelGroups = Readonly<Record<string, Readonly<Record<string, string>>>>;
type LabelRow = {
  group: string;
  name: string;
  pulls: number;
  lines: number | null;
  wait: number | null;
  passed: string | null;
};

/** 分け方を決めていないときに並べるラベルの数 */
const TOP = 15;

const common = (pulls: readonly Pull[]): Record<string, string> => {
  const used = [
    ...Map.groupBy(
      pulls.flatMap((pr) => pr.labels),
      (label) => label,
    ),
  ];
  const top = used.toSorted((a, b) => b[1].length - a[1].length).slice(0, TOP);
  return Object.fromEntries(top.map(([label]) => [label, label]));
};

/** groups を省くと、入った PR に多いラベルから並べる */
export const labels = (groups?: LabelGroups): Plugin<LabelRow[]> =>
  ship({
    name: 'labels',
    title: 'ラベルごと',
    icon: BookmarkIcon,
    group: 'レビューと PR',
    lead: 'ラベルは後から付け替えられるので、今の付き方で数える。1 本に 2 つ付いていれば、両方に入る。',
    async collect({ repo }) {
      const pass = await passes(repo);
      const merged = mergedOf(await repo.pulls());
      return Object.entries(groups ?? { ラベル: common(merged) }).flatMap(([group, names]) => {
        const row = (name: string, mine: typeof merged): LabelRow => ({
          group,
          name,
          pulls: mine.length,
          lines: mid(mine.map(lines)),
          wait: mid(mine.map(wait)),
          passed: ratio(mine.map((pr) => pass.get(pr.number) ?? null)),
        });
        const kinds = [...new Set(Object.values(names))].map((name) =>
          row(
            name,
            merged.filter((pr) => pr.labels.some((label) => names[label] === name)),
          ),
        );
        // 1 つも使っていない分類は出さない
        if (kinds.every(({ pulls }) => pulls === 0)) return [];
        return [
          ...kinds,
          row(
            'どれも付いていない',
            merged.filter((pr) => !pr.labels.some((label) => label in names)),
          ),
        ];
      });
    },
    panels: (rows) =>
      [...Map.groupBy(rows, ({ group }) => group)].map(([group, mine]) => ({
        type: 'table',
        title: group,
        head: ['ラベル', '入った PR', '行の中央値', '入るまで（分、中央値）', '一発で通った'],
        rows: mine.map(({ name, pulls, lines, wait, passed }) => [
          name,
          pulls,
          lines,
          wait,
          passed,
        ]),
      })),
  });
