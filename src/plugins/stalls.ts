/**
 * マージの停滞。
 *
 * - 「動いていた時間」は、PR・コミット・CI・マージのどれかが 1 つでもあった区切り（1 時間か 1 日）だけ。
 *   夜や休みのように、何も起きていない区切りは停滞に数えない
 * - 停滞は、開いている PR があるのに、動いていた区切りが 2 つ以上続けてマージ無しだった所
 */
import { PauseIcon } from '@najimu/icons/preact';

import type { Pull } from '../github/pulls.ts';
import type { Red, Run } from '../github/runs.ts';
import { percent, round1, sum } from '../math.ts';
import { definePlugin } from '../plugin.ts';
import { DAY, HOUR, short } from '../time.ts';
import { mergedOf, mid, perRepo } from './shared.ts';

const STATES = [
  'CI を待っている',
  'CI が落ちたまま',
  '既定ブランチの CI が落ちたまま',
  'CI が始まる前',
  'CI が通った後の待ち',
] as const;
export type StallState = (typeof STATES)[number];
/** 状態ごとの割合の表の題名。画面の「概要」が、この表を読む */
export const SPENT = '入った PR は、何に時間を使ったか';
export type Piece = { state: StallState; from: number; to: number };

/** 開いている間を、記録から分かる状態に切る。重なったら STATES の上のものを取る */
export function pieces(pr: Pull, runs: readonly Run[], red: readonly Red[], now: number): Piece[] {
  const end = pr.closed ?? now;
  const reds = red.map(
    ({ from, minutes }) => [from, minutes === null ? now : from + minutes * 60_000] as const,
  );
  // 取り消した回が動いていた間は CI 待ちに入れ、結果としては使わない
  const decided = runs.filter(
    ({ conclusion }) => conclusion === 'success' || conclusion === 'failure',
  );
  const until = (run: Run): number => (run.conclusion === 'in_progress' ? now : run.end);
  const cuts = [pr.created, end, ...runs.flatMap((run) => [run.start, until(run)]), ...reds.flat()]
    .filter((at) => at >= pr.created && at <= end)
    .toSorted((a, b) => a - b);
  const stateAt = (at: number): StallState => {
    if (runs.some((run) => run.start <= at && at < until(run))) return 'CI を待っている';
    const last = decided
      .filter((run) => run.end <= at)
      .toSorted((a, b) => a.end - b.end)
      .at(-1);
    if (last?.conclusion === 'failure') return 'CI が落ちたまま';
    if (reds.some(([from, to]) => from <= at && at < to)) return '既定ブランチの CI が落ちたまま';
    return last === undefined ? 'CI が始まる前' : 'CI が通った後の待ち';
  };
  return cuts.slice(1).flatMap((to, i) => {
    const from = cuts[i] ?? to;
    return to > from ? [{ state: stateAt((from + to) / 2), from, to }] : [];
  });
}

export type Gap = { from: number; to: number; active: number };
/** マージとマージの間で、動いていた区切りが 2 つ以上続けて空いた所。端の区切り（マージのあった所）は数えない */
export function gaps(
  merges: readonly number[],
  signs: readonly number[],
  isOpen: (from: number, to: number) => boolean,
  unit: number,
  now: number,
): Gap[] {
  const slot = (at: number): number => Math.floor(at / unit);
  const active = [...new Set(signs.map(slot))];
  const ordered = [...merges.toSorted((a, b) => a - b), now];
  return ordered.slice(1).flatMap((to, i) => {
    const from = ordered[i] ?? to;
    const count = active.filter((s) => s > slot(from) && s < slot(to)).length;
    return count >= 2 && isOpen(from, to) ? [{ from, to, active: count }] : [];
  });
}

type Data = {
  all: Piece[];
  per: Record<StallState, number[]>;
  stops: (Gap & { open: number; reason: string })[];
  stuck: [string, string, number][];
  unit: number;
};

const lengthIn = (list: readonly Piece[], state: StallState, from = 0, to = Infinity): number =>
  sum(
    list
      .filter((p) => p.state === state)
      .map((p) => Math.max(0, Math.min(p.to, to) - Math.max(p.from, from))),
  );

export const stalls = definePlugin<Data>({
  name: 'stalls',
  title: 'マージの停滞',
  icon: PauseIcon,
  group: '速さ',
  follows: 'all',
  lead: 'PR が開いてから入るまでの時間を、CI の記録から分かる状態に分ける。レビュー待ちとマージ待ちは、記録だけでは分けられない。',
  async collect({ repo, period }) {
    const [pulls, runs, mainRuns, red] = [
      await repo.pulls(),
      await repo.pullRuns(),
      await repo.mainRuns(),
      await repo.red(),
    ];
    const { now } = period;
    const unit = period.bucket === 'hour' ? HOUR : DAY;
    const byPull = await repo.runsByPull();
    const runsOf = (pr: Pull): Run[] => byPull.get(pr.number) ?? [];
    const merged = mergedOf(pulls);
    const cut = new Map(pulls.map((pr) => [pr, pieces(pr, runsOf(pr), red, now)]));
    const signs = [
      ...pulls.flatMap((pr) => [
        pr.created,
        ...(pr.merged === null ? [] : [pr.merged]),
        ...pr.commits.flatMap(({ at }) => at ?? []),
      ]),
      ...[...runs, ...mainRuns].map(({ start }) => start),
    ];
    const openIn = (from: number, to: number): Pull[] =>
      pulls.filter((pr) => pr.created < to && (pr.closed ?? Infinity) > from);
    const stops = gaps(
      merged.map((pr) => pr.merged),
      signs,
      (from, to) => openIn(from, to).length > 0,
      unit,
      now,
    ).map((gap) => {
      const waiting = openIn(gap.from, gap.to);
      const within = waiting.flatMap((pr) => cut.get(pr) ?? []);
      const [top] = STATES.map(
        (state) => [state, lengthIn(within, state, gap.from, gap.to)] as const,
      ).toSorted((a, b) => b[1] - a[1]);
      return { ...gap, open: waiting.length, reason: top?.[0] ?? '' };
    });
    // コンフリクトは、今のものしか分からない
    const allPulls = await repo.data.pulls();
    const conflicted = new Set(
      allPulls.filter(({ mergeable }) => mergeable === 'dirty').map(({ number }) => number),
    );
    const open = pulls.filter(({ state }) => state === 'open');
    const stuck = open.flatMap((pr): Data['stuck'] => {
      const moved = Math.max(
        pr.created,
        ...pr.commits.flatMap(({ at }) => at ?? []),
        ...runsOf(pr).map(({ end }) => end),
      );
      const slots = new Set(signs.filter((at) => at > moved).map((at) => Math.floor(at / unit)))
        .size;
      if (slots < 3) return [];
      const why = conflicted.has(pr.number) ? 'コンフリクト' : (cut.get(pr)?.at(-1)?.state ?? '');
      return [[`#${pr.number}`, why, slots]];
    });
    const lengths = STATES.map((state) => [
      state,
      merged.map((pr) => lengthIn(cut.get(pr) ?? [], state)),
    ]);
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- STATES の全部を、1 つずつ入れている
    const per = Object.fromEntries(lengths) as Data['per'];
    return { all: merged.flatMap((pr) => cut.get(pr) ?? []), per, stops, stuck, unit };
  },
  panels({ all, per, stops, stuck, unit }, { period }) {
    if (all.length === 0) return [];
    const total = sum(all.map(({ from, to }) => to - from));
    const name = unit === HOUR ? '時間' : '日';
    // 分までは書かない。公開のレポートにも出るため
    const when = (at: number): string => short(at, unit === HOUR ? 'hour' : 'day', period.tz);
    return [
      {
        type: 'table',
        title: SPENT,
        head: [
          '状態',
          '全体に占める割合（%）',
          '合計（時間）',
          'あった PR',
          'あった PR での中央値（分）',
        ],
        rows: STATES.map((state) => {
          const had = per[state].filter((ms) => ms > 0);
          return [
            state,
            percent(sum(had), total),
            round1(sum(had) / HOUR),
            had.length,
            mid(had.map((ms) => ms / 60_000)),
          ];
        }),
      },
      ...(stops.length === 0
        ? []
        : [
            {
              type: 'table' as const,
              title: 'リポジトリ全体で、マージが止まっていた所（長い順に 5 つ）',
              head: [
                '始まり',
                '終わり',
                `動いていた${name}`,
                '開いていた PR',
                'いちばん長かった状態',
              ],
              rows: stops
                .toSorted((a, b) => b.active - a.active)
                .slice(0, 5)
                .map((s) => [
                  when(s.from),
                  s.to === period.now ? '続いている' : when(s.to),
                  s.active,
                  s.open,
                  s.reason,
                ]),
            },
          ]),
      {
        type: 'text',
        text: `停滞は、開いている PR があるのに、何かが動いていた${name}が 2 つ以上、マージの無いまま過ぎた所。全部で ${stops.length} 回。何も起きていない${name}は数えない。`,
      },
      ...(stuck.length === 0
        ? []
        : [
            {
              type: 'table' as const,
              title: '開いたまま動いていない PR',
              head: ['PR', '今の状態', `動いていない間に過ぎた${name}`],
              rows: stuck.toSorted((a, b) => b[2] - a[2]),
            },
          ]),
    ];
  },
  overview: (all) => {
    if (all.every(({ data }) => data.all.length === 0)) return [];
    return [
      perRepo('入った PR が開いていた時間のうち（%）', STATES, all, (data) => {
        const list = data.flatMap((d) => d.all);
        const total = sum(list.map(({ from, to }) => to - from));
        return STATES.map((state) => percent(lengthIn(list, state), total));
      }),
    ];
  },
});
