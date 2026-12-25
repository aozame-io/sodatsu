import { FlaskIcon } from '@soroe/icons/preact';

import type { Ratio, ResultData, TestData } from '../data/types.ts';
import { change, LIMITS } from '../findings.ts';
import { median, percent, round1, sum } from '../math.ts';
import { byBucket, inside, type Period, type Span } from '../period.ts';
import { definePlugin, type Panel } from '../plugin.ts';
import { perRepo } from './shared.ts';

/** 表に出すテストの数 */
const MOST = 10;
/** カバレッジは少しずつしか動かないので、ほかの割合（10 ポイント）より小さい差から取り上げる */
const POINTS = 2;

/** CI の 1 回。いくつもの成果物に分かれていても、まとめて 1 つ */
type Run = { at: number; tests: number; skipped: number; seconds: number };
type Coverage = { at: number; lines: Ratio; branches: Ratio | null };
type Data = {
  /** 既定ブランチの回だけか */
  main: boolean;
  /** 読んだ回の数。ブランチは問わない */
  read: number;
  runs: Run[];
  /** 成果物の名前ごと。通った行の多い順。一部の環境でだけ走らせたものは、行が多くても割合が低い */
  coverage: { source: string; points: Coverage[] }[];
  flaky: { name: string; commits: number; runs: number }[];
  slow: { name: string; seconds: number; runs: number }[];
};

type Named = TestData & { key: string };
/** 同じ名前のテストが 1 回の中に 2 つあれば、別のものとして番号を付ける */
function named(tests: readonly TestData[]): Named[] {
  const seen = new Map<string, number>();
  return tests.map((test) => {
    const name = [test.suite, test.name].filter(Boolean).join(' › ');
    const count = (seen.get(name) ?? 0) + 1;
    seen.set(name, count);
    return { ...test, key: count === 1 ? name : `${name}（${count} つ目）` };
  });
}

type Tried = { sha: string | null; source: string; tests: Named[] };

/** CI の 1 回をやり直すと、同じ名前の成果物がもう 1 つできる。数えるのは後のほうだけ */
function runOf(results: readonly (ResultData & Tried)[]): Run {
  const latest = [...new Map(results.map((one) => [one.source, one])).values()];
  const every = latest.flatMap(({ tests }) => tests);
  // 環境を変えて同じテストを走らせたものは、1 つと数える
  const names = Map.groupBy(every, ({ key }) => key);
  return {
    at: Math.max(...latest.map(({ createdAt }) => createdAt)),
    tests: names.size,
    skipped: [...names.values()].filter((same) => same.every(({ status }) => status === 'skipped'))
      .length,
    seconds: sum(every.map(({ seconds }) => seconds ?? 0)),
  };
}

/** 同じコミットで、通ったことも落ちたこともあるテスト。コードが同じなので、揺れたのはテストか環境 */
function flakyOf(results: readonly Tried[]): Data['flaky'] {
  const found = new Map<string, { commits: Set<string>; runs: number }>();
  const tried = new Map<string, Set<TestData['status']>>();
  results.forEach((result, i) => {
    const { sha, source } = result;
    result.tests.forEach(({ key, status }) => {
      if (status === 'skipped') return;
      const own = found.get(key) ?? { commits: new Set(), runs: 0 };
      found.set(key, own);
      own.runs += 1;
      const commit = sha ?? `${i}`;
      const place = JSON.stringify([commit, source, key]);
      const had = tried.get(place) ?? new Set();
      tried.set(place, had.add(status));
      if (had.has('flaky') || (had.has('passed') && had.has('failed'))) own.commits.add(commit);
    });
  });
  return [...found]
    .flatMap(([name, { commits, runs }]) =>
      commits.size === 0 ? [] : [{ name, commits: commits.size, runs }],
    )
    .toSorted((a, b) => b.commits - a.commits || a.runs - b.runs);
}

function slowOf(results: readonly Tried[]): Data['slow'] {
  const took = Map.groupBy(
    results.flatMap(({ tests }) =>
      tests.filter(({ status, seconds }) => status !== 'skipped' && seconds !== null),
    ),
    ({ key }) => key,
  );
  return [...took]
    .map(([name, same]) => ({
      name,
      seconds: median(same.map(({ seconds }) => seconds ?? 0)) ?? 0,
      runs: same.length,
    }))
    .filter(({ seconds }) => seconds > 0)
    .toSorted((a, b) => b.seconds - a.seconds)
    .slice(0, MOST);
}

const rate = ({ covered, total }: Ratio): number | null => percent(covered, total);
/** その期間の終わりの値。カバレッジは溜まっていくものなので、平均しない */
const lastIn = <T extends { at: number }>(rows: readonly T[], span: Span): T | undefined =>
  rows.findLast(({ at }) => inside(at, span));
/** 区切りごとに、最後の回の値。回が無かった区切りは出さない */
const trend = <T extends { at: number }>(
  rows: readonly T[],
  period: Period,
  value: (row: T) => number | null,
) =>
  byBucket(rows, ({ at }) => at, period).flatMap(({ label, items }) => {
    const last = items.at(-1);
    const shown = last === undefined ? null : value(last);
    return shown === null ? [] : [{ label, value: shown }];
  });

export const tests = definePlugin<Data>({
  name: 'tests',
  title: 'テストとカバレッジ',
  icon: FlaskIcon,
  group: 'CI と品質',
  lead: 'カバレッジは、テストが通った行の割合。高くても、結果を正しく確かめているとは限らない。',
  async collect({ repo, period }) {
    const allResults = await repo.data.results();
    const all = allResults
      .filter(({ createdAt }) => createdAt <= period.now)
      .map((one) => ({ ...one, tests: named(one.tests ?? []), ran: one.tests !== null }));
    const own = all.filter(
      ({ branch, fork }) => !fork && (branch === null || branch === repo.branch),
    );
    const main = own.length > 0;
    const shown = main ? own : all;
    const ran = shown.filter((one) => one.ran);
    const runs = Map.groupBy(ran, ({ run, createdAt }) => run ?? `${createdAt}`);
    const covered = shown.flatMap(({ source, createdAt, coverage }) =>
      coverage === null ? [] : [{ source, at: createdAt, ...coverage }],
    );
    const recent = ran.filter(({ createdAt }) => inside(createdAt, period.last));
    return {
      main,
      read: new Set(all.map(({ run, createdAt }) => run ?? `${createdAt}`)).size,
      runs: [...runs.values()].map(runOf).toSorted((a, b) => a.at - b.at),
      coverage: [...Map.groupBy(covered, ({ source }) => source)]
        .map(([source, points]) => ({
          source,
          points: points.map(({ at, lines, branches }) => ({ at, lines, branches })),
        }))
        .toSorted(
          (a, b) => (b.points.at(-1)?.lines.covered ?? 0) - (a.points.at(-1)?.lines.covered ?? 0),
        ),
      flaky: flakyOf(all),
      slow: slowOf(recent.length > 0 ? recent : ran),
    };
  },
  panels({ main, read, runs, coverage, flaky, slow }, { repo, period }) {
    if (read === 0) return [];
    const where = main ? `${repo.branch} の` : '全部のブランチの';
    const panels: Panel[] = [];
    const [largest] = coverage;
    const covered = largest?.points.at(-1);
    if (largest !== undefined && covered !== undefined) {
      const before = lastIn(largest.points, period.prev);
      panels.push({
        type: 'stat',
        label: 'カバレッジ（行）',
        value: rate(covered.lines),
        unit: '%',
        hint: `${where}最後の回${coverage.length > 1 ? `の ${largest.source || '手元のフォルダ'}` : ''}。${covered.lines.covered.toLocaleString('ja-JP')} / ${covered.lines.total.toLocaleString('ja-JP')} 行${
          covered.branches === null ? '' : `、分岐は ${rate(covered.branches)}%`
        }`,
        compare: { prev: before === undefined ? null : rate(before.lines), better: 'up' },
      });
    }
    const now = runs.at(-1);
    if (now !== undefined) {
      const before = lastIn(runs, period.prev);
      panels.push(
        {
          type: 'stat',
          label: 'テストの数',
          value: now.tests,
          unit: '個',
          hint: `${where}最後の回。うち ${now.skipped} 個は飛ばしている`,
          compare: { prev: before?.tests ?? null },
        },
        {
          type: 'stat',
          label: 'テストの時間の合計',
          value: round1(now.seconds),
          unit: '秒',
          hint: '1 つずつの時間を足したもの。同時に走らせていれば、待つ時間はこれより短い',
          compare: { prev: before === undefined ? null : round1(before.seconds), better: 'down' },
        },
        {
          type: 'stat',
          label: '不安定なテスト',
          value: flaky.length,
          unit: '個',
          hint: `同じコミットで、通ったことも落ちたこともあるもの。読んだ ${read} 回から`,
        },
      );
    }
    if (largest !== undefined)
      panels.push({
        type: 'line',
        title: `${period.bucketLabel}ごとのカバレッジ（行）`,
        unit: '%',
        points: trend(largest.points, period, ({ lines }) => rate(lines)),
      });
    if (runs.length > 0)
      panels.push(
        {
          type: 'line',
          title: `${period.bucketLabel}ごとのテストの数`,
          unit: '個',
          points: trend(runs, period, (run) => run.tests),
        },
        {
          type: 'line',
          title: `${period.bucketLabel}ごとのテストの時間の合計`,
          unit: '秒',
          points: trend(runs, period, ({ seconds }) => round1(seconds)),
        },
      );
    if (coverage.length > 1)
      panels.push({
        type: 'table',
        title: '成果物ごとのカバレッジ（最後の回）',
        head: ['成果物', '行（%）', '数えた行', '分岐（%）'],
        rows: coverage.flatMap(({ source, points }) => {
          const last = points.at(-1);
          if (last === undefined) return [];
          return [
            [
              source || '手元のフォルダ',
              rate(last.lines),
              last.lines.total,
              last.branches && rate(last.branches),
            ],
          ];
        }),
      });
    if (flaky.length > 0)
      panels.push({
        type: 'table',
        title: flaky.length > MOST ? `不安定なテスト（多い順に ${MOST} 個）` : '不安定なテスト',
        head: ['テスト', '揺れたコミット', '走った回数'],
        rows: flaky.slice(0, MOST).map(({ name, commits, runs: count }) => [name, commits, count]),
      });
    if (slow.length > 0)
      panels.push({
        type: 'table',
        title: '時間のかかるテスト',
        head: ['テスト', '中央値（秒）', '走った回数'],
        rows: slow.map(({ name, seconds, runs: count }) => [
          name,
          Math.round(seconds * 100) / 100,
          count,
        ]),
      });
    if (!main)
      panels.push({
        type: 'text',
        text: `${repo.branch} の回が無いので、PR などの回で出している。PR ごとの違いも、推移に混ざる。`,
      });
    return panels;
  },
  overview: (all) =>
    all.every(({ data }) => data.read === 0)
      ? []
      : [
          perRepo(
            '最後の回',
            ['カバレッジ（行、%）', 'テスト', '飛ばしている', '不安定なテスト'],
            all,
            (data) => {
              const parts = data.flatMap(({ coverage }) => coverage[0]?.points.at(-1)?.lines ?? []);
              const ends = data.flatMap(({ runs }) => runs.at(-1) ?? []);
              const tested = ends.length > 0;
              return [
                percent(
                  sum(parts.map(({ covered }) => covered)),
                  sum(parts.map(({ total }) => total)),
                ),
                tested ? sum(ends.map(({ tests: count }) => count)) : null,
                tested ? sum(ends.map(({ skipped }) => skipped)) : null,
                tested ? sum(data.map(({ flaky }) => flaky.length)) : null,
              ];
            },
          ),
        ],
  findings({ coverage }, { period }) {
    const points = coverage[0]?.points ?? [];
    const side = (span: Span) => {
      const last = lastIn(points, span);
      return {
        value: last === undefined ? null : rate(last.lines),
        count: points.filter(({ at }) => inside(at, span)).length,
      };
    };
    // 1 回ごとに全部の行を数えた値なので、1 回ずつあれば比べられる
    const found = change(
      {
        label: 'カバレッジ（行）',
        kind: 'percent',
        unit: '%',
        counter: '回',
        last: side(period.last),
        prev: side(period.prev),
        better: 'up',
      },
      period.label,
      { ...LIMITS, points: POINTS, count: 1 },
    );
    return found === null || found.tone === 'thin' ? [] : [found];
  },
});
