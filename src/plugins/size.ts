import { RulerIcon } from '@soroe/icons/preact';

import type { Size } from '../github/repo.ts';
import { median, percent, sum } from '../math.ts';
import { definePlugin, type Panel } from '../plugin.ts';
import { PRODUCT, TESTS, type Weight } from '../rules.ts';
import { BUCKET_MS, floor, short } from '../time.ts';
import { lines, mergedOf, perRepo } from './shared.ts';

type Row = {
  merged: number;
  kind: string;
  viewpoint: string;
  weight: Weight;
  items: number;
  lines: number;
  growth: number;
  brokeMain: boolean | null;
};
type Data = { rows: Row[]; size: Size[] };
const WEIGHTS: readonly Weight[] = ['小', '中', '大'];

export const size = definePlugin<Data>({
  name: 'size',
  title: '規模と重さ',
  icon: RulerIcon,
  group: '量と大きさ',
  lead: '重さは、数える行（生成物など、数えない種類を除く）とファイル数で決める。',
  async collect({ repo }) {
    const checks = await repo.checks();
    return {
      rows: mergedOf(await repo.pulls()).map((pr) => ({
        merged: pr.merged,
        kind: pr.kind,
        viewpoint: pr.viewpoint,
        weight: pr.weight,
        items: pr.items,
        lines: lines(pr),
        growth: pr.netAdditions - pr.netDeletions,
        brokeMain: checks.get(pr.number)?.brokeMain ?? null,
      })),
      size: await repo.size(),
    };
  },
  panels({ rows, size: sizes }, { repo, period }) {
    const viewpoints = [...new Set(rows.map((row) => row.viewpoint))].map((name) => {
      const mine = rows.filter((row) => row.viewpoint === name);
      return { label: `${name}（PR ${mine.length}）`, value: sum(mine.map((row) => row.items)) };
    });
    const growth: { label: string; value: number }[] = [];
    const ordered = rows.toSorted((a, b) => a.merged - b.merged);
    let [total, next] = [0, 0];
    if (ordered[0] !== undefined)
      for (
        let at = floor(ordered[0].merged, period.bucket, period.tz);
        at <= period.now;
        at += BUCKET_MS[period.bucket]
      ) {
        for (; (ordered[next]?.merged ?? Infinity) < at + BUCKET_MS[period.bucket]; next += 1)
          total += ordered[next]?.growth ?? 0;
        growth.push({ label: short(at, period.bucket, period.tz), value: total });
      }
    const byPulls: Panel[] = [
      {
        type: 'table',
        title: 'PR の重さ',
        head: ['重さ', 'PR', '機能', '直し', 'その他', '行数の中央値', 'CI を落とした割合（%）'],
        rows: WEIGHTS.map((weight) => {
          const mine = rows.filter((row) => row.weight === weight);
          const judged = mine.filter((row) => row.brokeMain !== null);
          const middle = median(mine.map((row) => row.lines));
          return [
            weight,
            mine.length,
            ...['機能', '直し', 'その他'].map((k) => mine.filter((row) => row.kind === k).length),
            middle === null ? null : Math.round(middle),
            percent(judged.filter((row) => row.brokeMain === true).length, judged.length),
          ];
        }),
      },
      {
        type: 'bars',
        horizontal: true,
        title: '観点ごとの改善項目（PR 本文の箇条書きの数）',
        unit: '個',
        points: viewpoints.toSorted((a, b) => b.value - a.value),
      },
      { type: 'line', title: 'PR で増えた行の積み上げ', unit: '行', points: growth },
    ];
    const panels = rows.length === 0 ? [] : byPulls;
    if (sizes.length > 0) {
      const linesOf = (name: string): number =>
        sizes.find((row) => row.category === name)?.lines ?? 0;
      const product = linesOf(PRODUCT);
      const ratio = product === 0 ? '—' : String(Math.round((linesOf(TESTS) / product) * 10) / 10);
      const count = sum(sizes.map((row) => row.lines)).toLocaleString('ja-JP');
      const files = sum(sizes.map((row) => row.files)).toLocaleString('ja-JP');
      panels.push(
        {
          type: 'text',
          text: `今の ${repo.branch} は ${count} 行、${files} ファイル。製品コード 1 行あたりのテストは ${ratio} 行。`,
        },
        {
          type: 'table',
          title: 'リポジトリの大きさ',
          head: ['種類', 'ファイル', '行'],
          rows: sizes.map((row) => [row.category, row.files, row.lines]),
        },
      );
    }
    return panels;
  },
  overview: (all) => [
    perRepo('PR の重さ（全期間）', WEIGHTS, all, (data) => {
      const rows = data.flatMap((d) => d.rows);
      return WEIGHTS.map((weight) => rows.filter((row) => row.weight === weight).length);
    }),
  ],
});
