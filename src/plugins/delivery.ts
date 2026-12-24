import type { Red, Run } from '../github/repo.ts';
import { changes, ENOUGH } from '../findings.ts';
import { median, numbers, percent, quantile, round1 } from '../math.ts';
import { inside, type Period, type Span } from '../period.ts';
import { definePlugin, type Panel } from '../plugin.ts';
import { HOUR, minutes } from '../time.ts';
import { mergedOf, perRepo, wait } from './shared.ts';

type Row = {
  merged: number;
  /** どれも分 */
  coding: number | null;
  wait: number;
  release: number | null;
  /** 最初のコミットから、マージの後で最初に出たリリースまで */
  lead: number | null;
};
type Data = { rows: Row[]; releases: number[]; mainRuns: Run[]; red: Red[]; days: number };

const decided = (runs: readonly Run[]): Run[] =>
  runs.filter((run) => run.conclusion === 'success' || run.conclusion === 'failure');

function measure(all: readonly Data[], span: Span) {
  const rows = all.flatMap((d) => d.rows).filter((row) => inside(row.merged, span));
  const leads = numbers(rows.map((row) => row.lead));
  const runs = decided(all.flatMap((d) => d.mainRuns)).filter((run) => inside(run.start, span));
  const red = numbers(
    all.flatMap((d) => d.red).flatMap((r) => (inside(r.from, span) ? [r.minutes] : [])),
  );
  const lead = median(leads);
  return {
    merged: rows.length,
    deploys: all.flatMap((d) => d.releases).filter((at) => inside(at, span)).length,
    leadHours: lead === null ? null : round1(lead / 60),
    leads: leads.length,
    failPct: percent(runs.filter((run) => run.conclusion === 'failure').length, runs.length),
    runs: runs.length,
    recoverMin: round1(median(red)),
    reds: red.length,
    waitMin: round1(median(rows.map((row) => row.wait))),
  };
}

/** DORA の 2024 年の群の境目。越えなかった最初の段の名前。数回分の数字では、群を言わない */
function level(
  value: number | null,
  count: number,
  steps: readonly (readonly [number, string])[],
): string {
  if (value === null || count < ENOUGH) return '';
  const name = steps.find(([limit]) => value <= limit)?.[1] ?? '低相当';
  return `。全期間の数字は、DORA の群の目安で${name}`;
}

/** 期間いっぱいの数字。DORA の群の目安に使う */
function levels(data: Data, { now }: Period) {
  const all = measure([data], [0, now]);
  const { releases, days } = data;
  return {
    deploys: level(days === 0 ? null : days / releases.length, releases.length, [
      [1, 'エリート相当'],
      [7, '高相当'],
      [30, '中相当'],
    ]),
    lead: level(all.leadHours, all.leads, [
      [24, 'エリート相当'],
      [168, '高相当'],
      [720, '中相当'],
    ]),
    fail: level(all.failPct, all.runs, [
      [5, 'エリート相当'],
      [20, '中〜高相当'],
    ]),
    recover: level(all.recoverMin, all.reds, [
      [60, 'エリート相当'],
      [1440, '中〜高相当'],
      [10_080, '中相当'],
    ]),
  };
}

export const delivery = definePlugin<Data>({
  name: 'delivery',
  title: 'デリバリーの 4 指標',
  lead: '直近と、その前の同じ長さの期間を比べる。',
  async collect({ repo }) {
    const pulls = await repo.pulls();
    const releases = await repo.releases();
    const merged = mergedOf(pulls);
    const first = Math.min(...pulls.map((pr) => pr.created));
    const last = Math.max(first, ...merged.map((pr) => pr.merged));
    return {
      rows: merged.map((pr) => {
        const release = releases.find((at) => at >= pr.merged) ?? null;
        const { firstCommit } = pr;
        return {
          merged: pr.merged,
          coding: firstCommit === null ? null : minutes(firstCommit, pr.created),
          wait: wait(pr),
          release: release === null ? null : minutes(pr.merged, release),
          lead: release === null || firstCommit === null ? null : minutes(firstCommit, release),
        };
      }),
      releases,
      mainRuns: await repo.mainRuns(),
      red: await repo.red(),
      days: pulls.length === 0 ? 0 : Math.max(last - first, HOUR) / (24 * HOUR),
    };
  },
  panels(data, { repo, period }) {
    const [last, prev] = [measure([data], period.last), measure([data], period.prev)];
    const lv = levels(data, period);
    const stage = (name: string, values: number[]): (string | number | null)[] => [
      name,
      round1(median(values)),
      round1(quantile(values, 0.75)),
      values.length,
    ];
    const panels: Panel[] = [
      {
        type: 'stat',
        label: 'デプロイの頻度',
        value: last.deploys,
        unit: '回',
        hint: `リリースを出した回数${lv.deploys}`,
        compare: { prev: prev.deploys, better: 'up' },
      },
      {
        type: 'stat',
        label: '変更のリードタイム',
        value: last.leadHours,
        unit: '時間',
        hint: `最初のコミットから、次のリリースまで（中央値）${lv.lead}`,
        compare: { prev: prev.leadHours, better: 'down' },
      },
      {
        type: 'stat',
        label: '変更の失敗率',
        value: last.failPct,
        unit: '%',
        hint: `${repo.branch} の CI が落ちた割合で代わりにしている${lv.fail}`,
        compare: { prev: prev.failPct, better: 'down' },
      },
      {
        type: 'stat',
        label: '復旧までの時間',
        value: last.recoverMin,
        unit: '分',
        hint: `${repo.branch} が赤くなってから、緑に戻るまで（中央値）${lv.recover}`,
        compare: { prev: prev.recoverMin, better: 'down' },
      },
      {
        type: 'stat',
        label: 'マージ待ち',
        value: last.waitMin,
        unit: '分',
        hint: 'PR を開いてからマージまで（中央値）',
        compare: { prev: prev.waitMin, better: 'down' },
      },
      {
        type: 'table',
        title: '段階ごとの時間（全期間）',
        head: ['段階', '中央値（分）', '75%点（分）', 'PR'],
        rows: [
          stage('コミットからPRまで', numbers(data.rows.map((row) => row.coding))),
          stage(
            'マージ待ち',
            data.rows.map((row) => row.wait),
          ),
          stage('公開待ち', numbers(data.rows.map((row) => row.release))),
        ],
      },
    ];
    return panels;
  },
  overview: (all, { period }) => [
    perRepo(
      `直近${period.label}`,
      ['マージ', 'デプロイ', 'リードタイム（時間）', '失敗率（%）', '復旧（分）', 'マージ待ち（分）'],
      all,
      (data) => {
        const m = measure(data, period.last);
        return [
          m.merged,
          m.deploys,
          [m.leadHours, m.leads],
          [m.failPct, m.runs],
          [m.recoverMin, m.reds],
          [m.waitMin, m.merged],
        ];
      },
    ),
  ],
  findings(data, { repo, period }) {
    const [last, prev] = [measure([data], period.last), measure([data], period.prev)];
    return changes(
      [
        {
          label: '変更のリードタイム',
          kind: 'amount',
          unit: '時間',
          better: 'down',
          least: 1,
          last: { value: last.leadHours, count: last.leads },
          prev: { value: prev.leadHours, count: prev.leads },
        },
        {
          label: `${repo.branch} の CI が落ちた割合`,
          kind: 'percent',
          unit: '%',
          better: 'down',
          counter: '回',
          last: { value: last.failPct, count: last.runs },
          prev: { value: prev.failPct, count: prev.runs },
        },
        {
          label: 'マージ待ち',
          kind: 'amount',
          unit: '分',
          better: 'down',
          least: 10,
          last: { value: last.waitMin, count: last.merged },
          prev: { value: prev.waitMin, count: prev.merged },
        },
      ],
      period.label,
    );
  },
});
