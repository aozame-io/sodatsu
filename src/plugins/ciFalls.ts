import { CircleXIcon } from '@najimu/icons/preact';

import { changes } from '../findings.ts';
import type { Pull } from '../github/pulls.ts';
import type { FirstTry, Run } from '../github/runs.ts';
import { keysOf } from '../keys.ts';
import { median, numbers, percent, round1 } from '../math.ts';
import { inside } from '../period.ts';
import { definePlugin, type Panel } from '../plugin.ts';
import { categoryOf, PRODUCT, TESTS } from '../rules.ts';
import { minutes } from '../time.ts';
import { firstPass, mergedOf, perRepo } from './shared.ts';

/** 読む回の数。1 回ごとに API を呼ぶので、新しい方から */
export const LIMIT = 150;
/** 表に並べる手順の数 */
const TOP = 8;

const FIXES = {
  rerun: 'やり直しただけ（コードは同じ）',
  main: '既定ブランチなどを取りこんだだけ',
  tests: 'テストを直した（製品コードはそのまま）',
  code: '製品コードを直した',
  other: 'ほかを直した（設定やドキュメント）',
  rewritten: 'コミットを作り直した（force-push なので、直した所は分からない）',
  never: 'その PR では、まだ通っていない',
} as const;
type Fix = keyof typeof FIXES;
const KINDS = keysOf(FIXES);

/** 落ちた回 1 つ。minutes は、落ちてから通るまで */
type Fall = { start: number; step: string; fix: Fix; minutes: number | null };
type Data = {
  falls: Fall[];
  /** 古い方を読まずに切ったか */
  cut: boolean;
  /** 一発で通った PR の割合を、やり直しも数えたものと比べる */
  pass: { judged: number; passed: number; hidden: number };
};

/**
 * 最初に落ちたジョブの、落ちた手順。落ちた手順が残っていなければ、ジョブの名前。
 * 時間切れなどで打ち切られたジョブは、落ちた手順が残らない。その後に始まったジョブだけが落ちていれば、
 * それは「全部通ったか」を見るジョブなので、打ち切られたジョブの名前にする
 */
export function stepOf({ jobs }: FirstTry): string {
  const failed = jobs
    .filter((job) => job.conclusion === 'failure')
    .toSorted((a, b) => a.end - b.end);
  const [first] = failed;
  const stopped = jobs
    .filter((job) => job.conclusion === 'cancelled' || job.conclusion === 'timed_out')
    .toSorted((a, b) => a.end - b.end)
    .find((job) => first === undefined || job.end <= first.start);
  if (stopped !== undefined) return `${stopped.name}（打ち切り）`;
  const job = failed.find(({ failedStep }) => failedStep !== null) ?? first;
  return job?.failedStep ?? job?.name ?? '手順が分からない';
}

/**
 * 落ちた回の後、同じワークフローが最初に通った回と、その間に PR へ足したコミット。
 * どちらかのコミットが PR に残っていなければ、間は分からないので null
 */
function recovery(
  pr: Pick<Pull, 'commits'>,
  run: Run,
  runs: readonly Run[],
): { end: number | null; between: Pull['commits'] | null } {
  // やり直して通った回は、同じ回の end だけが新しくなっている
  if (run.attempt > 1 && run.conclusion === 'success') return { end: run.end, between: [] };
  const next = runs.find(
    (r) => r.workflow === run.workflow && r.start > run.start && r.conclusion === 'success',
  );
  if (next === undefined) return { end: null, between: [] };
  if (next.sha === run.sha) return { end: next.end, between: [] };
  const [from, to] = [run, next].map(({ sha }) =>
    pr.commits.findIndex((commit) => commit.sha === sha),
  );
  if (from === undefined || to === undefined || from < 0 || to < 0)
    return { end: next.end, between: null };
  return { end: next.end, between: pr.commits.slice(from + 1, to + 1) };
}

const unchanged = (falls: readonly Fall[]): number =>
  falls.filter(({ fix }) => fix === 'rerun' || fix === 'main').length;
const waits = (falls: readonly Fall[]): number | null =>
  round1(median(numbers(falls.map((fall) => fall.minutes))));
const bySteps = (falls: readonly Fall[]): [string, Fall[]][] =>
  [...Map.groupBy(falls, ({ step }) => step)].toSorted((a, b) => b[1].length - a[1].length);

export const ciFalls = definePlugin<Data>({
  name: 'ci-falls',
  title: 'CI が落ちてから通るまで',
  icon: CircleXIcon,
  group: 'CI と品質',
  follows: 'all',
  lead: 'PR の CI がどこで落ちて、何をして通ったか。',
  async collect({ repo }) {
    const pulls = await repo.pulls();
    const byPull = await repo.runsByPull();
    // やり直した回は、最後に通っていても、1 回目は落ちているかもしれない
    const suspects = pulls
      .flatMap((pr) => (byPull.get(pr.number) ?? []).map((run) => ({ pr, run })))
      .filter(({ run }) => run.attempt > 1 || run.conclusion === 'failure')
      .toSorted((a, b) => b.run.start - a.run.start);
    const chosen = suspects.slice(0, LIMIT);
    const tries = await repo.firstTries(chosen.map(({ run }) => run));
    const failed = chosen.flatMap(({ pr, run }, i) => {
      const first = tries[i];
      if (first?.conclusion !== 'failure') return [];
      return [{ pr, run, first, ...recovery(pr, run, byPull.get(pr.number) ?? []) }];
    });

    const own = failed.map(({ between }) =>
      (between ?? []).filter(({ merge }) => !merge).map(({ sha }) => sha),
    );
    const shas = [...new Set(own.flat())];
    const files = await repo.commitFiles(shas);
    const touched = new Map(
      shas.map((sha, i) => [
        sha,
        (files[i] ?? []).map((name) => categoryOf(name, repo.categories)),
      ]),
    );
    const fixOf = (end: number | null, between: number | null, mine: readonly string[]): Fix => {
      if (end === null) return 'never';
      if (between === null) return 'rewritten';
      if (between === 0) return 'rerun';
      if (mine.length === 0) return 'main';
      const changed = new Set(mine.flatMap((sha) => touched.get(sha) ?? []));
      if (changed.has(PRODUCT)) return 'code';
      return changed.has(TESTS) ? 'tests' : 'other';
    };
    const falls = failed.map(({ run, first, end, between }, i): Fall => {
      const step = stepOf(first);
      return {
        start: run.start,
        step: repo.options.ci === undefined ? `${run.workflow} / ${step}` : step,
        fix: fixOf(end, between?.length ?? null, own[i] ?? []),
        // 続けて push すると、後の回が先に通り終わることがある
        minutes: end === null ? null : Math.max(0, minutes(first.end, end)),
      };
    });

    const checks = await repo.checks();
    const fell = new Set(failed.map(({ pr }) => pr.number));
    const judged = mergedOf(pulls).filter((pr) => firstPass(checks.get(pr.number)) !== null);
    const passed = judged.filter((pr) => firstPass(checks.get(pr.number)) === true);
    return {
      falls,
      cut: suspects.length > LIMIT,
      pass: {
        judged: judged.length,
        passed: passed.length,
        hidden: passed.filter((pr) => fell.has(pr.number)).length,
      },
    };
  },
  panels({ falls, cut, pass }) {
    if (falls.length === 0) return [];
    const count = (fix: Fix): number => falls.filter((fall) => fall.fix === fix).length;
    const steps = bySteps(falls);
    const panels: Panel[] = [
      {
        type: 'stat',
        label: 'PR の CI が落ちた回',
        value: falls.length,
        unit: '回',
        hint: `やり直す前の、1 回目の結果で数える${cut ? `。新しい方から ${LIMIT} 回だけを調べた` : ''}`,
      },
      {
        type: 'stat',
        label: 'コードを直さずに通った',
        value: percent(unchanged(falls), falls.length),
        unit: '%',
        hint: `やり直しただけ ${count('rerun')} 回、ほかのブランチを取りこんだだけ ${count('main')} 回${count('rewritten') === 0 ? '' : `。コミットを作り直した ${count('rewritten')} 回は、分からないので入っていない`}`,
      },
      {
        type: 'stat',
        label: '落ちてから通るまで',
        value: waits(falls),
        unit: '分',
        hint: `中央値。通った ${falls.length - count('never')} 回で測る`,
        headline: true,
      },
    ];
    // 途中で切ると、やり直した PR を数え落とす
    if (!cut)
      panels.push({
        type: 'stat',
        label: 'やり直しも数えた、一発で通った PR',
        value: percent(pass.passed - pass.hidden, pass.judged),
        unit: '%',
        hint: `GitHub の一覧には最後の結果しか残らないので、「一発で通った PR」の ${percent(pass.passed, pass.judged) ?? '—'}% には、やり直して通った ${pass.hidden} 本も入っている`,
      });
    panels.push(
      {
        type: 'table',
        title: '何をして通ったか',
        head: ['したこと', '回', '割合（%）', '通るまでの中央値（分）'],
        rows: KINDS.filter((fix) => count(fix) > 0).map((fix) => {
          const own = falls.filter((fall) => fall.fix === fix);
          return [FIXES[fix], own.length, percent(own.length, falls.length), waits(own)];
        }),
      },
      {
        type: 'table',
        title: `どの手順で落ちたか${steps.length > TOP ? `（全部で ${steps.length} 個のうち、多い方から ${TOP} 個）` : ''}`,
        head: [
          '最初に落ちた手順',
          '回',
          '割合（%）',
          'コードを直さずに通った回',
          '通るまでの中央値（分）',
        ],
        rows: steps
          .slice(0, TOP)
          .map(([step, own]) => [
            step,
            own.length,
            percent(own.length, falls.length),
            unchanged(own),
            waits(own),
          ]),
      },
    );
    return panels;
  },
  overview: (all) => {
    if (all.every(({ data }) => data.falls.length === 0)) return [];
    return [
      perRepo(
        '全期間',
        ['PR の CI が落ちた回', 'コードを直さずに通った（%）', '通るまで（分）'],
        all,
        (data) => {
          const falls = data.flatMap((d) => d.falls);
          const passed = falls.filter((fall) => fall.minutes !== null).length;
          return [
            falls.length,
            [percent(unchanged(falls), falls.length), falls.length],
            [waits(falls), passed],
          ];
        },
      ),
    ];
  },
  findings({ falls, cut }, { period }) {
    // 比べる期間の途中で切れていたら、少なく数えた側と比べることになる
    const oldest = Math.min(...falls.map(({ start }) => start));
    if (cut && oldest > period.prev[0]) return [];
    const side = (span: typeof period.last) => {
      const own = falls.filter(({ start }) => inside(start, span));
      return { value: percent(unchanged(own), own.length), count: own.length };
    };
    return changes(
      [
        {
          label: 'CI が落ちた後、コードを直さずに通った割合',
          kind: 'percent',
          unit: '%',
          better: 'down',
          counter: '回',
          last: side(period.last),
          prev: side(period.prev),
        },
      ],
      period.label,
    );
  },
});
