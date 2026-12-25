import type { Period } from '../period.ts';
/**
 * 画面に渡すもの。公開向けでは、数えた後の数字だけを渡す。PR の題名と 1 本ごとの時刻は、
 * ページのどこかに入っていれば誰でも読めるので、出さないだけでなく、入れない。
 */
import { type Finding, OTHER } from '../plugin.ts';
import { share } from '../plugins/shared.ts';
import { type Bucket, HOUR } from '../time.ts';
import type { Counted } from './compare.ts';
import { METRICS, type MetricId, numbersOf, titleOf } from './metrics.ts';
import type { Rows } from './rows.ts';
import type { Choices, View } from './view.ts';

export type Screen = Counted & {
  /** まとめのページでは null */
  repo: string | null;
  now: number;
  tz: number;
  bucket: Bucket;
  view: View;
  choices: Choices & { windows: readonly number[] };
  /** 種類ごとの、一発で通った割合。全期間 */
  viewpoints: { name: string; value: number | null; count: number }[];
  /** 画面の数字に無い「変わった所」。自作のプラグインのものも入る。group は、言ったプラグインの分類 */
  findings: (Finding & { group: string })[];
  /** 読むときの注意の数 */
  notes: number;
  /** 公開向けなら null */
  rows: Rows | null;
  /** まとめのページで、リポジトリごとの数字。1 本ずつの行は、まとめの rows にだけ入れる */
  members: (Screen & { repo: string })[];
};

/** 選べる「直近」の長さ（時間） */
const WINDOWS: Record<Bucket, readonly number[]> = {
  hour: [6, 12, 24, 36],
  day: [7 * 24, 14 * 24, 28 * 24],
  week: [28 * 24, 56 * 24, 112 * 24],
};
/** 公開向けの棒は、標準のグラフの区切り（1 時間）より細かくしない */
const PUBLIC_MIN = 8;

export const choicesOf = (period: Period, rows: boolean, plugins: readonly string[]): Choices => ({
  hours: (period.last[1] - period.last[0]) / HOUR,
  windows: null,
  many: false,
  min: rows ? 1 : PUBLIC_MIN,
  rows,
  plugins,
  shown: plugins,
});

export function screenOf(
  rows: Rows,
  period: Period,
  view: View,
  choices: Choices,
  findings: readonly Finding[],
  sections: readonly { plugin: string; group: string }[],
  notes: number,
  members: Screen['members'] = [],
): Screen {
  const windows = [...new Set([...WINDOWS[period.bucket], view.hours])]
    .filter((hours) => hours >= choices.min)
    .toSorted((a, b) => a - b);
  const own = METRICS.map((metric) => titleOf(metric, rows.branch));
  return {
    repo: rows.repo,
    branch: rows.branch,
    now: rows.now,
    tz: rows.tz,
    bucket: period.bucket,
    view,
    choices: { ...choices, windows },
    numbers: Object.fromEntries(
      windows.map((hours) => [
        hours,
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- METRICS は、全部の MetricId を 1 つずつ持つ
        Object.fromEntries(METRICS.map((m) => [m.id, numbersOf(rows, m, hours)])) as Record<
          MetricId,
          ReturnType<typeof numbersOf>
        >,
      ]),
    ),
    viewpoints: [...Map.groupBy(rows.pulls, (pr) => pr.viewpoint)]
      .map(([name, pulls]) => ({ name, ...share(pulls.map((pr) => pr.firstPass)) }))
      .toSorted((a, b) => (a.value ?? 0) - (b.value ?? 0)),
    findings: findings
      .filter(
        ({ tone, text }) =>
          tone !== 'thin' && !own.some((title) => text.startsWith(`${title}が、`)),
      )
      .map((finding) => ({
        ...finding,
        group: sections.find(({ plugin }) => plugin === finding.plugin)?.group ?? OTHER,
      })),
    notes,
    rows: choices.rows ? rows : null,
    members,
  };
}
