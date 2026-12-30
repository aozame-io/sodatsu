/** DORA の指標の数え方と、群の目安。 */
import { ENOUGH } from '../findings.ts';
import type { Run } from '../github/runs.ts';
import { median, numbers, percent, round1, roundHours } from '../math.ts';
import { inside, type Period, type Span } from '../period.ts';
import type { Deploy } from './deploys.ts';
import { share } from './shared.ts';

type Row = {
  merged: number;
  /** どれも分 */
  coding: number | null;
  wait: number;
  release: number | null;
  /** 最初のコミットから、マージの後で最初に出たリリースまで */
  lead: number | null;
};
export type Data = {
  rows: Row[];
  /** 出せたもの。古い順 */
  deploys: Deploy[];
  /** 出そうとした回と、出せたか。リリースには失敗の記録が無いので null */
  tries: { at: number; ok: boolean }[] | null;
  /** 直るまでの時間。続いていれば null */
  recoveries: { from: number; minutes: number | null }[];
  mainRuns: Run[];
  /** 障害のラベルかファイルが決めてあるか。無ければ、失敗率と復旧は CI で代わりにする */
  incidents: boolean;
  /** 障害を直した PR が分かるか。無ければ、直しの PR だけのデプロイで代わりにする */
  fixesKnown: boolean;
  source: string;
  days: number;
};

const decided = (runs: readonly Run[]): Run[] =>
  runs.filter((run) => run.conclusion === 'success' || run.conclusion === 'failure');

export function measure(all: readonly Data[], span: Span) {
  const rows = all.flatMap((d) => d.rows).filter((row) => inside(row.merged, span));
  const leads = numbers(rows.map((row) => row.lead));
  const red = numbers(
    all.flatMap((d) => d.recoveries).flatMap((r) => (inside(r.from, span) ? [r.minutes] : [])),
  );
  const deploys = all.flatMap((d) => d.deploys).filter(({ at }) => inside(at, span));
  const tries = all.flatMap((d) => d.tries ?? []).filter(({ at }) => inside(at, span));
  // 障害で数えるリポジトリと、CI で代わりにするリポジトリが混ざることがある
  const judged = [
    ...all
      .filter((d) => d.incidents)
      .flatMap((d) => d.deploys)
      .filter(({ at }) => inside(at, span))
      .map(({ failed }) => failed),
    ...decided(all.filter((d) => !d.incidents).flatMap((d) => d.mainRuns))
      .filter((run) => inside(run.start, span))
      .map((run) => run.conclusion === 'failure'),
  ];
  const lead = median(leads);
  return {
    merged: rows.length,
    deploys: deploys.length,
    reworkPct: share(deploys.map(({ rework }) => rework)).value,
    brokenPct: percent(tries.filter(({ ok }) => !ok).length, tries.length),
    tries: tries.length,
    leadHours: lead === null ? null : roundHours(lead / 60),
    leads: leads.length,
    failPct: percent(judged.filter(Boolean).length, judged.length),
    runs: judged.length,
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
export function levels(data: Data, { now }: Period) {
  const all = measure([data], [0, now]);
  const { deploys, days } = data;
  return {
    deploys: level(days === 0 ? null : days / deploys.length, deploys.length, [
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
