import { AppsIcon } from '@najimu/icons/preact';

import { changes, ENOUGH } from '../findings.ts';
import type { Pull } from '../github/pulls.ts';
import { median, percent, round1, sum } from '../math.ts';
import { inside, perBucket } from '../period.ts';
import { definePlugin, type Panel } from '../plugin.ts';
import { HOUR } from '../time.ts';
import { countKind, lines, mergedOf, perRepo, tellsKind, UNTOLD } from './shared.ts';

const round = (value: number | null): number | null => (value === null ? null : Math.round(value));

type Row = { merged: number; kind: Pull['kind']; files: number; lines: number };
type Data = { rows: Row[]; open: number; days: number; releases: number; commits: number };

const total = (all: readonly Data[], of: (data: Data) => number): number =>
  all.reduce((s, data) => s + of(data), 0);

/** 全体の数字は PR を全部合わせて出すので、1 つのリポジトリに寄っていれば、その数字とほぼ同じになる */
function mostly(all: readonly { repo: string; data: Data }[]): Panel[] {
  const merged = sum(all.map(({ data }) => data.rows.length));
  const top = all.toSorted((a, b) => b.data.rows.length - a.data.rows.length)[0];
  if (top === undefined || merged < ENOUGH || top.data.rows.length < merged * 0.8) return [];
  const text = `マージした PR ${merged} 本のうち ${top.data.rows.length} 本が ${top.repo} なので、このページの「全体」は、ほぼ ${top.repo} の数字。`;
  return [{ type: 'text', text }];
}

export const output = definePlugin<Data>({
  name: 'output',
  title: 'アウトプット',
  icon: AppsIcon,
  group: '量と大きさ',
  follows: 'all',
  async collect({ repo }) {
    const [pulls, releases, commits] = [
      await repo.pulls(),
      await repo.releases(),
      await repo.commits(),
    ];
    const merged = mergedOf(pulls);
    const first = Math.min(...pulls.map((pr) => pr.created));
    const last = Math.max(first, ...merged.map((pr) => pr.merged));
    return {
      rows: merged.map((pr) => ({
        merged: pr.merged,
        kind: pr.kind,
        files: pr.netFiles,
        lines: lines(pr),
      })),
      open: pulls.filter((pr) => pr.state === 'open').length,
      days: pulls.length === 0 ? 0 : Math.max(last - first, HOUR) / (24 * HOUR),
      releases: releases.length,
      commits: commits.length,
    };
  },
  panels({ rows, open, days, releases, commits }, { repo, period }) {
    const missed = rows.filter((row) => row.kind === null).length;
    const kinds = `機能 ${countKind(rows, '機能')}、直し ${countKind(rows, '直し')}${missed === 0 ? '' : `、見分けられない ${missed}`}`;
    // 始めて数時間のリポジトリを 1 日に引き延ばすと、大きすぎる数字になる
    const perDay = days < 1 ? '' : `1 日あたり ${round1(rows.length / days)} 本。`;
    return [
      {
        type: 'stat',
        label: 'マージした PR',
        value: rows.length,
        unit: '本',
        hint: `${tellsKind(rows) || rows.length === 0 ? kinds : UNTOLD}。${perDay}開いたままは ${open} 本`,
      },
      {
        type: 'stat',
        label: 'リリース',
        value: releases,
        unit: '回',
        hint: `${repo.branch} のコミットは ${commits.toLocaleString('ja-JP')} 個`,
      },
      {
        type: 'stat',
        label: 'PR 1 本のファイル数',
        value: round(median(rows.map((row) => row.files))),
        hint: '中央値。生成物など、数えない種類は除く',
      },
      {
        type: 'stat',
        label: 'PR 1 本の行数',
        value: round(median(rows.map((row) => row.lines))),
        unit: '行',
        hint: '足した行と消した行の合計の中央値',
      },
      {
        type: 'bars',
        title: `${period.bucketLabel}ごとの、マージした PR の本数`,
        unit: '本',
        points: perBucket(
          rows.map((row) => row.merged),
          period,
        ),
      },
    ];
  },
  overview: (all) => [
    perRepo(
      '全期間',
      ['マージした PR', '直しの割合（%）', 'リリース', '行数の中央値'],
      all,
      (d) => {
        const rows = d.flatMap((data) => data.rows);
        // 見分けられないリポジトリは、直しが 0 本なのではない
        const told = d.filter((data) => tellsKind(data.rows)).flatMap((data) => data.rows);
        return [
          rows.length,
          [percent(countKind(told, '直し') ?? 0, told.length), told.length],
          total(d, (data) => data.releases),
          [round(median(rows.map((row) => row.lines))), rows.length],
        ];
      },
    ),
    ...mostly(all),
  ],
  findings({ rows }, { period }) {
    const side = (span: typeof period.last) => {
      const found = rows.filter((row) => inside(row.merged, span));
      return { count: found.length, lines: round(median(found.map((row) => row.lines))) };
    };
    const [last, prev] = [side(period.last), side(period.prev)];
    return changes(
      [
        {
          label: 'PR 1 本の行数（中央値）',
          kind: 'amount',
          unit: '行',
          better: 'down',
          least: 50,
          last: { value: last.lines, count: last.count },
          prev: { value: prev.lines, count: prev.count },
        },
      ],
      period.label,
    );
  },
});
