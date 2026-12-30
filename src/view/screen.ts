import type { Table } from '../bi/table.ts';
import { type Period, startOf } from '../period.ts';
/**
 * 画面に渡すもの。公開向けでは、数えた後の数字だけを渡す。PR の題名と 1 本ごとの時刻は、
 * ページのどこかに入っていれば誰でも読めるので、出さないだけでなく、入れない。
 */
import { type Finding, OTHER } from '../plugin.ts';
import { share } from '../plugins/shared.ts';
import type { Section } from '../report.ts';
import { type Bucket, HOUR } from '../time.ts';
import type { Counted } from './compare.ts';
import type { TeamEvent } from './events.ts';
import { METRICS, numbersOf, titleOf } from './metrics.ts';
import type { Rows } from './rows.ts';
import { type Spent, spentIn, type Tail, tailIn } from './spent.ts';
import { termOf } from './term.ts';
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
  /** 期間（Term の key）ごとの、画面の数字に無い「変わった所」。自作のプラグインのものも入る。group は、言ったプラグインの分類 */
  findings: Record<string, (Finding & { group: string })[]>;
  /** 期間ごとの、PR が開いていた時間の内訳。名前は Term の key */
  spent: Readonly<Record<string, readonly Spent[]>>;
  /** 期間ごとの、長く開いていた PR。言えるだけの本数が無ければ null */
  tail: Readonly<Record<string, Tail | null>>;
  /** 読むときの注意の数 */
  notes: number;
  /** 公開向けなら null */
  rows: Rows | null;
  /** まとめのページで、リポジトリごとの数字。1 本ずつの行は、まとめの rows にだけ入れる */
  members: (Screen & { repo: string })[];
  /** 見張りの線を越えたもの。まとめでは、どのリポジトリのものかが付く */
  crossed?: (Finding & { repo?: string })[];
  /** チームに起きたこと。古い順。公開向けには入れない */
  events?: TeamEvent[];
  /** ボードで使う表。公開向けでは空。まとめでは、全部のリポジトリをつないだもの */
  tables: Table[];
};

/** 選べる「直近」の長さ（時間）。1 日より短いと、たまたまの差しか見えないので並べない */
const WINDOWS: Record<Bucket, readonly number[]> = {
  hour: [24, 3 * 24, 7 * 24],
  day: [7 * 24, 14 * 24, 28 * 24, 90 * 24],
  week: [7 * 24, 14 * 24, 28 * 24, 90 * 24],
};
/** データより長いものは、全部が入るいちばん短いもの 1 つだけを残す */
const reaching = (windows: readonly number[], since: number, now: number): number[] =>
  windows.filter((_, i) => i === 0 || now - (windows[i - 1] ?? 0) * HOUR > since);
/** 公開向けの棒は、標準のグラフの区切り（1 時間）より細かくしない */
const PUBLIC_MIN = 8;

export const choicesOf = (
  period: Period,
  rows: boolean,
  plugins: readonly string[],
  since: number,
): Choices => ({
  since,
  hours: (period.last[1] - period.last[0]) / HOUR,
  windows: null,
  many: false,
  min: rows ? 1 : PUBLIC_MIN,
  rows,
  plugins,
  shown: plugins,
});

/** 画面で選べる長さ */
export const windowsOf = (
  { bucket, now }: Period,
  view: Pick<View, 'hours' | 'panels'>,
  choices: Choices,
): number[] =>
  [
    ...new Set([
      ...reaching(WINDOWS[bucket], choices.since, now),
      choices.hours,
      view.hours,
      ...view.panels.flatMap(({ hours }) => hours ?? []),
    ]),
  ]
    .filter((hours) => hours >= choices.min)
    .toSorted((a, b) => a - b);

export const viewpointsOf = (rows: Rows): Screen['viewpoints'] =>
  [...Map.groupBy(rows.pulls, (pr) => pr.viewpoint)]
    .map(([name, pulls]) => ({ name, ...share(pulls.map((pr) => pr.firstPass)) }))
    .toSorted((a, b) => (a.value ?? 0) - (b.value ?? 0));

export function screenOf(
  rows: Rows,
  period: Period,
  view: View,
  choices: Choices,
  findings: Readonly<Record<string, readonly Finding[]>>,
  sections: readonly Pick<Section, 'plugin' | 'group'>[],
  notes: number,
  members: Screen['members'] = [],
  tables: Table[] = [],
): Screen {
  const windows = windowsOf(period, view, choices);
  const own = METRICS.map((metric) => titleOf(metric, rows.branch));
  return {
    repo: rows.repo,
    branch: rows.branch,
    now: rows.now,
    tz: rows.tz,
    bucket: period.bucket,
    view,
    choices: { ...choices, windows },
    first: startOf(rows.first, rows.tz),
    numbers: Object.fromEntries(
      windows.map((hours) => [hours, numbersOf(rows, termOf(rows.now, hours))]),
    ),
    viewpoints: viewpointsOf(rows),
    findings: Object.fromEntries(
      Object.entries(findings).map(([key, list]) => [
        key,
        list
          .filter(
            ({ tone, text }) =>
              tone !== 'thin' && !own.some((title) => text.startsWith(`${title}が、`)),
          )
          .map((finding) => ({
            ...finding,
            group: sections.find(({ plugin }) => plugin === finding.plugin)?.group ?? OTHER,
          })),
      ]),
    ),
    spent: Object.fromEntries(
      windows.map((hours) => [hours, spentIn(rows, termOf(rows.now, hours), choices)]),
    ),
    tail: Object.fromEntries(
      windows.map((hours) => [hours, tailIn(rows, termOf(rows.now, hours), choices)]),
    ),
    notes,
    rows: choices.rows ? rows : null,
    members,
    tables: choices.rows ? tables : [],
  };
}
