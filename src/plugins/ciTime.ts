import { ClockIcon } from '@najimu/icons/preact';

import { type Change, changes } from '../findings.ts';
import type { Repo } from '../github/repo.ts';
import type { Job, Run } from '../github/runs.ts';
import { median, percent, quantile, round1, sum } from '../math.ts';
import { inside, type Period, type Span } from '../period.ts';
import { definePlugin, type Panel } from '../plugin.ts';
import { BUCKET_MS, floor, minutes, short, steps } from '../time.ts';
import { perRepo } from './shared.ts';

/** ジョブを読む回の数。期間ごとに 1 回ずつ API を呼ぶので、多ければ間を空けて選ぶ */
const SAMPLE = 50;
/** CI の時間は PR の行数ほど散らばらないので、小さめの変化から取り上げる */
const RATIO = 1.25;
/** 表に並べるジョブの数 */
const TOP = 12;

type Timed = { start: number; minutes: number };
/** ジョブまで読んだ回 */
type Detailed = {
  /** どのジョブも動いていなかった秒 */
  idle: number;
  /** wait は秒、work は分 */
  jobs: { name: string; wait: number; work: number; last: boolean }[];
};
type Data = {
  pulls: Timed[];
  main: Timed[];
  detail: { last: Detailed[]; prev: Detailed[] };
  /** 全部のワークフローを数えている */
  all: boolean;
};

/** 端から端まで、同じ間隔で limit 個まで選ぶ。新しい方に偏らせない */
export function spread<T>(items: readonly T[], limit: number): T[] {
  if (items.length <= limit) return [...items];
  return Array.from({ length: limit }, (_, i) =>
    Math.round((i * (items.length - 1)) / (limit - 1)),
  ).flatMap((at) => items.slice(at, at + 1));
}

/** 始まりから終わりまでのうち、どのジョブも動いていなかった時間（ミリ秒） */
export function idleOf(start: number, end: number, jobs: readonly Job[]): number {
  let idle = 0;
  let until = start;
  // oxlint-disable-next-line no-restricted-syntax -- 重なりを除くため、ここまでの終わりを持って進む
  for (const job of jobs.toSorted((a, b) => a.start - b.start)) {
    idle += Math.max(0, Math.min(job.start, end) - until);
    until = Math.max(until, job.end);
  }
  return idle + Math.max(0, end - until);
}

/**
 * かかった時間を測れる回。落ちた回は途中で終わり、やり直した回は間が空くので、
 * どちらも「通るまでに待つ時間」にならない
 */
const measurable = (runs: readonly Run[]): Run[] =>
  runs.filter((run) => run.conclusion === 'success' && run.attempt === 1 && run.timed);
const timed = (runs: readonly Run[]): Timed[] =>
  runs.map((run) => ({ start: run.start, minutes: minutes(run.start, run.end) }));

async function detailOf(repo: Repo, runs: readonly Run[], span: Span): Promise<Detailed[]> {
  const chosen = spread(
    runs.filter((run) => inside(run.start, span)),
    SAMPLE,
  );
  const jobs = await repo.jobs(chosen);
  return chosen.map((run, i) => {
    const ran = (jobs[i] ?? []).filter((job) => job.conclusion === 'success');
    const end = Math.max(...ran.map((job) => job.end));
    return {
      idle: idleOf(run.start, run.end, ran) / 1000,
      jobs: ran.map((job) => ({
        name: repo.options.ci === undefined ? `${run.workflow} / ${job.name}` : job.name,
        wait: (job.start - job.queued) / 1000,
        work: minutes(job.start, job.end),
        last: job.end === end,
      })),
    };
  });
}

function measure(runs: readonly Timed[], span: Span) {
  const values = runs.filter((run) => inside(run.start, span)).map((run) => run.minutes);
  return {
    count: values.length,
    median: round1(median(values)),
    p75: round1(quantile(values, 0.75)),
  };
}

function byJob(runs: readonly Detailed[]) {
  const groups = Map.groupBy(
    runs.flatMap((run) => run.jobs),
    (job) => job.name,
  );
  return [...groups]
    .map(([name, jobs]) => ({
      name,
      count: jobs.length,
      work: round1(median(jobs.map((job) => job.work))),
      p75: round1(
        quantile(
          jobs.map((job) => job.work),
          0.75,
        ),
      ),
      wait: round1(median(jobs.map((job) => job.wait))),
      last: percent(jobs.filter((job) => job.last).length, jobs.length),
    }))
    .toSorted((a, b) => (b.work ?? 0) - (a.work ?? 0));
}

const idle = (runs: readonly Detailed[]): number | null =>
  round1(median(runs.map((run) => run.idle)));
/** ジョブを全部足した時間 */
const machine = (runs: readonly Detailed[]): number | null =>
  round1(median(runs.map((run) => sum(run.jobs.map((job) => job.work)))));

/** 区切りごとの中央値。CI が走らなかった区切りは 0 */
function trend(runs: readonly Timed[], { bucket, tz }: Period) {
  const groups = Map.groupBy(runs, (run) => floor(run.start, bucket, tz));
  const starts = [...groups.keys()].toSorted((a, b) => a - b);
  const [first, last] = [starts[0], starts.at(-1)];
  if (first === undefined || last === undefined) return [];
  return steps(first, last, BUCKET_MS[bucket]).map((at) => ({
    label: short(at, bucket, tz),
    value: round1(median((groups.get(at) ?? []).map((run) => run.minutes))) ?? 0,
  }));
}

export const ciTime = definePlugin<Data>({
  name: 'ci-time',
  title: 'CI の時間',
  icon: ClockIcon,
  group: 'CI と品質',
  lead: '一度で通った回だけで測る。落ちた回は途中で終わり、やり直した回は間が空くので除く。',
  async collect({ repo, period }) {
    const pulls = measurable(await repo.pullRuns());
    return {
      pulls: timed(pulls),
      main: timed(measurable(await repo.mainRuns())),
      detail: {
        last: await detailOf(repo, pulls, period.last),
        prev: await detailOf(repo, pulls, period.prev),
      },
      all: repo.options.ci === undefined,
    };
  },
  panels({ pulls, main, detail, all }, { repo, period }) {
    if (pulls.length === 0 && main.length === 0) return [];
    const [last, prev] = [measure(pulls, period.last), measure(pulls, period.prev)];
    const [mainLast, mainPrev] = [measure(main, period.last), measure(main, period.prev)];
    const jobs = byJob(detail.last);
    const each = all ? 'ワークフロー 1 つごとに数える' : 'CI が始まってから終わるまで';
    const sampled = `直近から選んだ ${detail.last.length} 回の中央値`;
    const panels: Panel[] = [
      {
        type: 'stat',
        label: 'PR の CI にかかる時間',
        value: last.median,
        unit: '分',
        hint: `中央値。${each}。直近の ${last.count} 回`,
        compare: { prev: prev.median, better: 'down' },
      },
      {
        type: 'stat',
        label: '遅いとき（75%点）',
        value: last.p75,
        unit: '分',
        hint: '4 回に 1 回は、これより長くかかる',
        compare: { prev: prev.p75, better: 'down' },
      },
      {
        type: 'stat',
        label: 'うち、何も動いていない時間',
        value: idle(detail.last),
        unit: '秒',
        hint: `マシンが空くのを待つなど、どのジョブも動いていなかった時間。${sampled}`,
        compare: { prev: idle(detail.prev), better: 'down' },
      },
      {
        type: 'stat',
        label: 'ジョブを全部足した時間',
        value: machine(detail.last),
        unit: '分',
        hint: `並べて走る分も足した、マシンを使う時間。${sampled}`,
        compare: { prev: machine(detail.prev), better: 'down' },
      },
      {
        type: 'stat',
        label: `${repo.branch} の CI にかかる時間`,
        value: mainLast.median,
        unit: '分',
        hint: `中央値。直近の ${mainLast.count} 回`,
        compare: { prev: mainPrev.median, better: 'down' },
      },
      {
        type: 'bars',
        title: `${period.bucketLabel}ごとの、PR の CI にかかる時間（中央値）`,
        unit: '分',
        points: trend(pulls, period),
      },
    ];
    if (jobs.length > 0) {
      panels.push(
        {
          type: 'table',
          title: `長いジョブ（PR の CI、直近${period.label}）`,
          head: [
            'ジョブ',
            '実行の中央値（分）',
            '実行の75%点（分）',
            '始まるまでの待ち（秒）',
            '最後に終わった割合（%）',
            '回',
          ],
          rows: jobs.slice(0, TOP).map((j) => [j.name, j.work, j.p75, j.wait, j.last, j.count]),
        },
        {
          type: 'text',
          text: `「最後に終わった割合」が高いジョブを短くすると、CI 全体が早く終わりやすい。${jobs.length > TOP ? `長い方から ${TOP} 個だけ並べた（全部で ${jobs.length} 個）。` : ''}`,
        },
      );
    }
    return panels;
  },
  overview: (all, { period }) => [
    perRepo(
      `直近${period.label}`,
      ['PR の CI（分）', '75%点（分）', '何も動いていない時間（秒）', '全部足した時間（分）', '回'],
      all,
      (data) => {
        const m = measure(
          data.flatMap((d) => d.pulls),
          period.last,
        );
        const detail = data.flatMap((d) => d.detail.last);
        return [
          [m.median, m.count],
          [m.p75, m.count],
          [idle(detail), detail.length],
          [machine(detail), detail.length],
          m.count,
        ];
      },
    ),
  ],
  findings({ pulls, detail }, { period }) {
    const [last, prev] = [measure(pulls, period.last), measure(pulls, period.prev)];
    const found = changes(
      [
        {
          label: 'PR の CI にかかる時間',
          kind: 'amount',
          unit: '分',
          better: 'down',
          least: 1,
          ratio: RATIO,
          counter: '回',
          last: { value: last.median, count: last.count },
          prev: { value: prev.median, count: prev.count },
        },
      ],
      period.label,
    );
    // 全体が変わらなくても、1 つのジョブだけ延びていることがある。いちばん動いたものだけを取り上げる
    const before = new Map(byJob(detail.prev).map((job) => [job.name, job]));
    const moved = byJob(detail.last)
      .flatMap((job) => {
        const old = before.get(job.name);
        if (old === undefined) return [];
        const c: Change = {
          label: `ジョブ「${job.name}」の実行時間`,
          kind: 'amount',
          unit: '分',
          better: 'down',
          least: 1,
          ratio: RATIO,
          counter: '回',
          last: { value: job.work, count: job.count },
          prev: { value: old.work, count: old.count },
        };
        const size = Math.abs((job.work ?? 0) - (old.work ?? 0));
        return changes([c], period.label)
          .filter(({ tone }) => tone !== 'thin')
          .map((finding) => ({ finding, size }));
      })
      .toSorted((a, b) => b.size - a.size)[0];
    return moved === undefined ? found : [...found, moved.finding];
  },
});
