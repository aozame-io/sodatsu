/** 同時に開いている PR どうしのぶつかり。取りこみの手間と、一緒に触られやすいファイル。 */
import { LayersIcon } from '@najimu/icons/preact';

import { median, percent, sum } from '../math.ts';
import { definePlugin } from '../plugin.ts';
import { categoryOf, isCounted } from '../rules.ts';
import { lines, mergedOf, mid, passes, ratio } from './shared.ts';

type Row = {
  weight: string;
  /** 開いたときに、すでに開いていた PR の数 */
  others: number;
  passed: boolean | null;
  lines: number;
  own: number;
  merges: number;
};
type Data = { rows: Row[]; files: { name: string; pairs: number; pulls: number }[] };

const BANDS: readonly (readonly [label: string, from: number, to: number])[] = [
  ['0〜2 本', 0, 3],
  ['3〜5 本', 3, 6],
  ['6 本以上', 6, Infinity],
];

function add(to: Map<string, number>, name: string): void {
  to.set(name, (to.get(name) ?? 0) + 1);
}

export const collisions = definePlugin<Data>({
  name: 'collisions',
  title: '同時に進む PR',
  icon: LayersIcon,
  group: 'レビューと PR',
  follows: 'all',
  lead: '開いたときに、ほかの PR が何本開いていたか。開いている長さに引きずられないように、開いた瞬間で数える。',
  async collect({ repo }) {
    const pulls = await repo.pulls();
    const merged = mergedOf(pulls);
    const pass = await passes(repo);
    const names = new Map(
      merged.map((pr) => [
        pr.number,
        pr.files
          .map(({ name }) => name)
          .filter((name) => isCounted(categoryOf(name, repo.categories), repo.categories)),
      ]),
    );
    const [pairs, touched] = [new Map<string, number>(), new Map<string, number>()];
    // oxlint-disable-next-line no-restricted-syntax -- PR の組を総当たりするので、途中の配列を作らない
    for (const [i, pr] of merged.entries()) {
      const mine = new Set(names.get(pr.number));
      mine.forEach((name) => add(touched, name));
      // oxlint-disable-next-line no-restricted-syntax -- 上と同じ
      for (const other of merged.slice(i + 1))
        if (other.created < pr.merged && pr.created < other.merged)
          // oxlint-disable-next-line no-restricted-syntax -- 上と同じ
          for (const name of names.get(other.number) ?? []) if (mine.has(name)) add(pairs, name);
    }
    return {
      rows: merged.map((pr) => ({
        weight: pr.weight,
        others: pulls.filter(
          (o) => o !== pr && o.created <= pr.created && (o.closed ?? Infinity) > pr.created,
        ).length,
        passed: pass.get(pr.number) ?? null,
        lines: lines(pr),
        own: pr.commits.filter(({ merge }) => !merge).length,
        merges: pr.commits.filter(({ merge }) => merge).length,
      })),
      files: [...pairs]
        .map(([name, count]) => ({ name, pairs: count, pulls: touched.get(name) ?? 0 }))
        .toSorted((a, b) => b.pairs - a.pairs),
    };
  },
  panels({ rows, files }) {
    if (rows.length === 0) return [];
    const [merges, own] = [sum(rows.map((r) => r.merges)), sum(rows.map((r) => r.own))];
    const pulled = rows.filter((row) => row.merges > 0).length;
    const band = ([, from, to]: (typeof BANDS)[number]): Row[] =>
      rows.filter(({ others }) => others >= from && others < to);
    return [
      {
        type: 'stat',
        label: '同時に開いている PR',
        value: median(rows.map((row) => row.others)),
        unit: '本',
        hint: 'PR を開いたときに、すでに開いていた数の中央値',
      },
      {
        type: 'stat',
        label: 'ほかの変更を取りこんだ PR',
        value: percent(pulled, rows.length),
        unit: '%',
        hint: `${pulled} / ${rows.length} 本。PR の中のコミット ${merges + own} 個のうち ${merges} 個が、取りこみのマージ`,
      },
      {
        type: 'table',
        title: '同時に開いていた数と、一発で通った割合',
        head: ['開いたときの、ほかの PR', 'PR', '行の中央値', '小', '中', '大'],
        rows: BANDS.map((b) => [
          b[0],
          band(b).length,
          mid(band(b).map((row) => row.lines)),
          ...['小', '中', '大'].map((w) =>
            ratio(
              band(b)
                .filter((row) => row.weight === w)
                .map((row) => row.passed),
            ),
          ),
        ]),
      },
      {
        type: 'text',
        text: '同じ重さの PR どうしで見ても差があるかを見る表。混んでいる時間は、使ったモデルや時期も違うので、混んだせいで落ちたとは言えない。',
      },
      {
        type: 'table',
        title: '同時に進む PR が、一緒に触ったファイル（上から 10）',
        head: ['ファイル', '重なった PR の組', '触った PR'],
        rows: files.slice(0, 10).map(({ name, pairs, pulls }) => [name, pairs, pulls]),
      },
    ];
  },
});
