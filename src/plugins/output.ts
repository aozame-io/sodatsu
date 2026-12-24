import { changes } from '../findings.ts';
import { median, percent, round1 } from '../math.ts';
import { inside, perBucket } from '../period.ts';
import { definePlugin } from '../plugin.ts';
import { HOUR } from '../time.ts';
import { lines, mergedOf, perRepo } from './shared.ts';

const round = (value: number | null): number | null => (value === null ? null : Math.round(value));

type Row = { merged: number; kind: string; files: number; lines: number };
type Data = { rows: Row[]; open: number; days: number; releases: number; commits: number };

const total = (all: readonly Data[], of: (data: Data) => number): number =>
  all.reduce((s, data) => s + of(data), 0);

export const output = definePlugin<Data>({
  name: 'output',
  title: 'アウトプット',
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
    const count = (kind: string): number => rows.filter((row) => row.kind === kind).length;
    const perDay = days === 0 ? 0 : (round1(rows.length / days) ?? 0);
    return [
      {
        type: 'stat',
        label: 'マージした PR',
        value: rows.length,
        unit: '本',
        hint: `機能 ${count('機能')}、直し ${count('直し')}。1 日あたり ${perDay} 本。開いたままは ${open} 本`,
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
    perRepo('アウトプット', ['マージした PR', '直しの割合（%）', 'リリース', '行数の中央値'], all, (d) => {
      const rows = d.flatMap((data) => data.rows);
      return [
        rows.length,
        percent(rows.filter((row) => row.kind === '直し').length, rows.length),
        total(d, (data) => data.releases),
        round(median(rows.map((row) => row.lines))),
      ];
    }),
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
