/** ワークフローとジョブごとの、通った割合と時間、同じコードで結果が変わった回。 */
import { LayersIcon } from '@najimu/icons/preact';

import type { Repo } from '../github/repo.ts';
import { type Run, toRun } from '../github/runs.ts';
import { median, percent, quantile, round1 } from '../math.ts';
import { inside, type Span } from '../period.ts';
import { definePlugin, type Panel } from '../plugin.ts';
import { minutes } from '../time.ts';
import { spread } from './ciJobs.ts';
import { type JobRow, jobsTable, type Row, runsTable } from './ciTables.ts';
import { perRepo } from './shared.ts';

/** ジョブを読む回の数。1 回ごとに API を呼ぶ */
const SAMPLE = 50;
/** 同じコードで結果が変わった組を、調べる数。1 組で 2 度ほど API を呼ぶ */
const PAIRS = 30;
/** 表に並べる数 */
const TOP = 15;

type Data = {
  runs: Row[];
  jobs: { rows: JobRow[]; read: number; label: string };
  /** 同じコードで、落ちてから通ったジョブ。1 組につき、ジョブ 1 つに 1 行 */
  flaky: { names: string[]; read: number; found: number; cut: boolean };
};
/** 同じコードで、先に落ちて、後で通った 2 回。やり直した回なら、同じ回の 1 回目と最後 */
type Pair = { fell: Run; passed: Run };

export function pairsOf(runs: readonly Run[]): Pair[] {
  const again = runs
    .filter(({ attempt, conclusion }) => attempt > 1 && conclusion === 'success')
    .map((run) => ({ fell: { ...run, attempt: 1 }, passed: run }));
  const twice = [...Map.groupBy(runs, ({ workflow, sha }) => `${workflow}\n${sha}`).values()]
    .filter((list) => list.length > 1)
    .flatMap((list): Pair[] => {
      const sorted = list.toSorted((a, b) => a.start - b.start);
      const passed = sorted.findLast(({ conclusion }) => conclusion === 'success');
      const fell = sorted.find(({ conclusion }) => conclusion === 'failure');
      if (passed === undefined || fell === undefined || fell.start > passed.start) return [];
      return [{ fell, passed }];
    });
  return [...again, ...twice].toSorted((a, b) => b.passed.start - a.passed.start);
}

async function flakyOf(repo: Repo, runs: readonly Run[]) {
  const all = pairsOf(runs);
  const pairs = all.slice(0, PAIRS);
  const [fell, passed] = [
    await repo.jobs(pairs.map((pair) => pair.fell)),
    await repo.jobs(pairs.map((pair) => pair.passed)),
  ];
  const names = pairs.map(({ fell: { workflow } }, i) => {
    const ok = new Set(
      (passed[i] ?? [])
        .filter(({ conclusion }) => conclusion === 'success')
        .map(({ name }) => name),
    );
    return (fell[i] ?? [])
      .filter(({ name, conclusion }) => conclusion === 'failure' && ok.has(name))
      .map(({ name }) => `${workflow} / ${name}`);
  });
  return {
    names: names.flat(),
    read: pairs.length,
    cut: all.length > PAIRS,
    found: names.filter((list) => list.length > 0).length,
  };
}

const settledIn = (runs: readonly Row[], span: Span): Row[] =>
  runs.filter(({ start }) => inside(start, span));
const spent = (rows: readonly { ok: boolean; minutes: number | null }[]): number[] =>
  rows.flatMap((row) => (row.ok && row.minutes !== null ? [row.minutes] : []));
const passRate = (rows: readonly { ok: boolean }[]): number | null =>
  percent(rows.filter(({ ok }) => ok).length, rows.length);
/** よく落ちるものから。同じなら、よく動くものから */
const byName = <T extends { name: string; ok: boolean }>(rows: readonly T[]): [string, T[]][] =>
  [...Map.groupBy(rows, ({ name }) => name)].toSorted(
    ([, a], [, b]) => (passRate(a) ?? 0) - (passRate(b) ?? 0) || b.length - a.length,
  );
const more = (count: number): string =>
  count > TOP ? `（全部で ${count} 個のうち、よく落ちる方から ${TOP} 個）` : '';

export const ciWorkflows = definePlugin<Data>({
  name: 'ci-workflows',
  title: 'ワークフローとジョブ',
  icon: LayersIcon,
  group: 'CI と品質',
  follows: 'term',
  lead: 'PR も既定ブランチも定期の回も入れた、通った割合と時間。取り消した回は数えない。',
  async collect({ repo, period }) {
    const all = await repo.data.runs(repo.options.ci);
    const events = new Map(all.map(({ id, event }) => [id, event]));
    const settled = all
      .map(toRun)
      .filter(({ conclusion }) => conclusion === 'success' || conclusion === 'failure');
    const chosen = spread(
      settled.filter(({ start }) => inside(start, period.last)),
      SAMPLE,
    );
    const jobs = await repo.jobs(chosen);
    const flaky = await flakyOf(repo, settled);
    return {
      runs: settled.map((run) => ({
        id: run.id,
        attempt: run.attempt,
        event: events.get(run.id) ?? '',
        branch: run.branch,
        name: run.workflow,
        start: run.start,
        ok: run.conclusion === 'success',
        minutes: run.timed && run.attempt === 1 ? minutes(run.start, run.end) : null,
      })),
      jobs: {
        read: chosen.length,
        label: period.label,
        rows: chosen.flatMap(({ id, workflow }, i) =>
          (jobs[i] ?? [])
            .filter(({ conclusion }) => conclusion === 'success' || conclusion === 'failure')
            .map((job) => ({
              name: `${workflow} / ${job.name}`,
              run: id,
              workflow,
              job: job.name,
              at: job.start,
              ok: job.conclusion === 'success',
              minutes: minutes(job.start, job.end),
              wait: (job.start - job.queued) / 1000,
            })),
        ),
      },
      flaky,
    };
  },
  panels({ runs, jobs, flaky }, { period }) {
    if (runs.length === 0) return [];
    const [last, prev] = [settledIn(runs, period.last), settledIn(runs, period.prev)];
    const flows = byName(last);
    const own = byName(jobs.rows);
    const fragile = [...Map.groupBy(flaky.names, (name) => name)].toSorted(
      (a, b) => b[1].length - a[1].length,
    );
    const panels: Panel[] = [
      {
        type: 'stat',
        label: '通った回の割合',
        value: passRate(last),
        unit: '%',
        hint: `全部のワークフローの、直近の ${last.length} 回。やり直した回は、最後の結果で数える`,
        compare: { prev: passRate(prev), better: 'up' },
      },
      {
        type: 'stat',
        label: '同じコードで結果が変わった回',
        value: flaky.found,
        unit: '回',
        hint: `やり直すか、もう一度走らせたら通った回。${flaky.cut ? `多いので、新しい方から ${flaky.read} 組だけを調べた` : '全期間'}`,
      },
    ];
    if (flows.length > 0)
      panels.push({
        type: 'table',
        title: `ワークフローごと、直近${period.label}${more(flows.length)}`,
        head: [
          'ワークフロー',
          '通った割合（%）',
          '落ちた回',
          '時間の中央値（分）',
          '時間の90%点（分）',
          '回',
        ],
        rows: flows
          .slice(0, TOP)
          .map(([name, rows]) => [
            name,
            passRate(rows),
            rows.filter(({ ok }) => !ok).length,
            round1(median(spent(rows))),
            round1(quantile(spent(rows), 0.9)),
            rows.length,
          ]),
      });
    if (own.length > 0)
      panels.push({
        type: 'table',
        title: `ジョブごと、直近${jobs.label}から選んだ ${jobs.read} 回${more(own.length)}`,
        head: ['ジョブ', '通った割合（%）', '落ちた回', '時間の中央値（分）', '回'],
        rows: own
          .slice(0, TOP)
          .map(([name, rows]) => [
            name,
            passRate(rows),
            rows.filter(({ ok }) => !ok).length,
            round1(median(spent(rows))),
            rows.length,
          ]),
      });
    if (fragile.length > 0)
      panels.push({
        type: 'table',
        title: `不安定なジョブ（同じコードで、落ちてから通った。${flaky.cut ? `新しい方から ${flaky.read} 組` : '全期間'}）`,
        head: ['ジョブ', '回'],
        rows: fragile.slice(0, TOP).map(([name, times]) => [name, times.length]),
      });
    return panels;
  },
  tables: ({ runs, jobs }, { repo }) => [runsTable(runs, repo), jobsTable(jobs, repo.name)],
  overview: (all, { period }) => {
    if (all.every(({ data }) => data.runs.length === 0)) return [];
    return [
      perRepo(
        `直近${period.label}`,
        ['通った回の割合（%）', '同じコードで結果が変わった回（調べた分）', '回'],
        all,
        (data) => {
          const rows = settledIn(
            data.flatMap(({ runs }) => runs),
            period.last,
          );
          return [
            [passRate(rows), rows.length],
            data.reduce((total, { flaky }) => total + flaky.found, 0),
            rows.length,
          ];
        },
      ),
    ];
  },
});
