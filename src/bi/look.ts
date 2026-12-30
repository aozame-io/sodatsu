/** 見せ方の一覧と、どの答えに合うか。描くのは src/client/looks.tsx。 */
import { numbers } from '../math.ts';
import type { Answer } from './answer.ts';
import type { Query } from './query.ts';
import { canAdd, type Counted, isTime } from './shape.ts';
import type { LookStyle } from './style.ts';

export type LookId =
  | 'number'
  | 'gauge'
  | 'line'
  | 'area'
  | 'bar'
  | 'stacked'
  | 'share'
  | 'rank'
  | 'donut'
  | 'treemap'
  | 'funnel'
  | 'heatmap'
  | 'histogram'
  | 'box'
  | 'waterfall'
  | 'scatter'
  | 'table'
  | 'rows';

type Seen = { answer: Answer; adds: boolean; hasRows: boolean; style: LookStyle };
export type LookKind = {
  id: LookId;
  title: string;
  /** 何を見るのに向くか */
  about: string;
  /** 上から何個まで。ここを越えると、読める形にならない */
  top?: number;
  /** 大きい順に並べる。省くと、答えの順 */
  order?: 'large';
  /** 使わない分け方。分けたあとの上限で行が抜けないように、数える前に外す */
  drops?: 'both' | 'by' | 'split';
  /** その前の期間と、いつも並べて数える */
  compares?: true;
  /** 効く設定。画面には、これだけを出す */
  uses: readonly (keyof LookStyle)[];
  /** 合わないときは、その理由と、どうすればよいか */
  whyNot?: (seen: Seen) => string | null;
};

const below = ({ answer }: Seen): boolean =>
  answer.series.some(({ values }) => numbers(values).some((value) => value < 0));
const needsSum = (seen: Seen): string | null => {
  if (!seen.adds)
    return '平均、中央値、割合などは、足しても全体の数字にならない。数か合計にするか、棒で見る。';
  return below(seen) ? '0 より小さい数字があるので、全体のうちの割合にできない。棒で見る。' : null;
};
const needsOne = ({ answer }: Seen): string | null =>
  answer.series.length > 1 ? '分け方を 1 つにする。' : null;
const needsBy = ({ answer }: Seen): string | null =>
  answer.by === null ? '何で分けるかを決める。' : null;
/** 違う単位の数字は、1 つの軸に並べると大きさを比べられない */
const needsUnit = ({ answer }: Seen): string | null =>
  new Set(answer.series.map(({ unit }) => unit ?? answer.unit)).size > 1
    ? '単位が違う数字が混ざっている。表で見る。'
    : null;
const needsFall = ({ answer }: Seen): string | null => {
  const values = numbers(answer.series[0]?.values ?? []);
  return values.some((value, i) => value > (values[i - 1] ?? value))
    ? '段が進むほど減っていく数字のときに使う。ランキングで見る。'
    : null;
};
const needsKind = ({ answer }: Seen): string | null =>
  isTime(answer) ? '時間ではなく、種類などで分ける。' : null;
const needsAdds = ({ adds }: Seen): string | null =>
  adds ? null : '平均や中央値などは、増減を足しても全体の増減にならない。数か合計にする。';
const needsRows = ({ hasRows }: Seen): string | null =>
  hasRows ? null : '元の行が無いので、出せない。';
const firstOf =
  (...checks: readonly ((seen: Seen) => string | null)[]) =>
  (seen: Seen): string | null =>
    checks.map((check) => check(seen)).find((found) => found !== null) ?? null;

const ALL: readonly LookKind[] = [
  {
    id: 'number',
    drops: 'both',
    title: '数字',
    about: 'いまの数字と、その前との差',
    uses: ['goal', 'better', 'levels', 'digits'],
  },
  {
    id: 'gauge',
    drops: 'both',
    title: 'メーター',
    about: '上限や目標のうち、どこまで来たか',
    uses: ['min', 'max', 'goal', 'levels', 'digits'],
    whyNot: ({ answer, style }) =>
      gaugeMax(answer, style) === null ? '「いちばん大きい数字」か目標を決める。' : null,
  },
  {
    id: 'line',
    title: '折れ線',
    about: '時間での動き。目標、傾き、その前の期間も重ねられる',
    uses: ['goal', 'average', 'trend', 'min', 'max', 'height', 'digits'],
    whyNot: firstOf(needsBy, needsUnit),
  },
  {
    id: 'area',
    title: '面',
    about: '時間での動きを、量として見る',
    uses: ['goal', 'average', 'trend', 'min', 'max', 'height', 'digits'],
    whyNot: firstOf(needsBy, needsUnit),
  },
  {
    id: 'bar',
    title: '棒',
    about: 'まとまりごとに比べる',
    uses: ['goal', 'levels', 'average', 'trend', 'min', 'max', 'height', 'digits'],
    top: 30,
    whyNot: firstOf(needsBy, needsUnit),
  },
  {
    id: 'stacked',
    title: '積み上げ',
    about: '合計と、その中身',
    uses: ['goal', 'average', 'trend', 'max', 'height', 'digits'],
    top: 30,
    whyNot: firstOf(needsBy, needsSum),
  },
  {
    id: 'share',
    title: '割合の棒',
    about: '中身の割合が、どう変わったか',
    uses: ['height', 'digits'],
    top: 30,
    whyNot: firstOf(needsBy, needsSum),
  },
  {
    id: 'rank',
    title: 'ランキング',
    about: '名前が長いものや、数が多いものを、大きい順に',
    uses: ['levels', 'max', 'digits'],
    order: 'large',
    top: 15,
    whyNot: firstOf(needsBy, needsOne),
  },
  {
    id: 'donut',
    title: '円',
    about: '6 個くらいまでの内訳',
    uses: ['digits'],
    order: 'large',
    top: 5,
    whyNot: firstOf(needsBy, needsOne, needsSum),
  },
  {
    id: 'treemap',
    title: '面積',
    about: '何十個もある内訳',
    uses: ['digits'],
    order: 'large',
    top: 60,
    whyNot: firstOf(needsBy, needsSum),
  },
  {
    id: 'funnel',
    title: 'じょうご',
    about: '段階ごとに、どれだけ残ったか',
    uses: ['digits'],
    top: 12,
    whyNot: firstOf(needsBy, needsOne, needsSum, needsFall),
  },
  {
    id: 'heatmap',
    title: '色の濃さの表',
    about: '2 つの分け方が重なる所の、多い少ない',
    uses: ['min', 'max', 'digits'],
    top: 30,
    whyNot: firstOf(needsBy, needsUnit, ({ answer }) =>
      answer.series.length < 2 ? '分け方を 2 つにする。' : null,
    ),
  },
  {
    id: 'histogram',
    drops: 'both',
    title: '散らばり方',
    about: '1 件ずつの大きさが、どこに集まっているか',
    uses: ['x', 'height', 'digits'],
    whyNot: needsRows,
  },
  {
    id: 'box',
    drops: 'split',
    title: '箱ひげ図',
    about: 'まとまりごとの散らばり方。箱に半分が入り、線が真ん中',
    uses: ['x', 'log', 'max', 'digits'],
    top: 15,
    whyNot: firstOf(needsRows, needsBy, needsKind),
  },
  {
    id: 'waterfall',
    drops: 'split',
    compares: true,
    title: '増減の内訳',
    about: 'その前の期間から、何がどれだけ増えて減ったか',
    uses: ['digits'],
    whyNot: firstOf(needsBy, needsAdds, needsKind),
  },
  {
    id: 'scatter',
    drops: 'by',
    title: '散布図',
    about: '2 つの数字の関係。1 件が 1 つの点',
    uses: ['x', 'y', 'goal', 'height', 'digits'],
    whyNot: needsRows,
  },
  {
    id: 'table',
    title: '表',
    about: '並べ替えられる表。分け方が 2 つなら、縦横の表',
    uses: ['levels', 'digits'],
  },
  {
    id: 'rows',
    drops: 'both',
    title: '1 件ずつの一覧',
    about: '元の行をそのまま',
    uses: ['columns', 'digits'],
    whyNot: needsRows,
  },
];
export const LOOKS: readonly LookKind[] = ALL;
export const LOOK_IDS: readonly LookId[] = ALL.map(({ id }) => id);
export const lookOf = (id: LookId): LookKind => {
  const found = ALL.find((look) => look.id === id);
  if (found === undefined) throw new Error(`見せ方「${id}」は無い`);
  return found;
};

export const seenOf = (
  answer: Answer,
  query: Counted,
  hasRows: boolean,
  style: LookStyle,
): Seen => ({ answer, adds: canAdd(query), hasRows, style });

/** メーターの終わり。決めていなければ、割合なら 100、目標があれば目標 */
export const gaugeMax = ({ unit }: Pick<Answer, 'unit'>, { max, goal }: LookStyle): number | null =>
  max ?? (unit === '%' ? 100 : (goal ?? null));

/** この見せ方で数える形にする。外した分け方は、問い合わせの側に残っているので、グラフを替えると戻る */
export function askedFor(look: LookId, query: Query): Query {
  const { drops, compares } = lookOf(look);
  // 累計や、その前との差は、分けた組の間の計算なので、分けないなら使えない
  const { by: _, after: __, compare: ___, ...one } = query;
  if (drops === 'by') return one;
  const { split: ____, more: _____, ...whole } = one;
  if (drops === 'both') return whole;
  if (drops !== 'split') return query;
  return {
    ...whole,
    ...(query.by === undefined ? {} : { by: query.by }),
    ...(compares === true ? { compare: true } : {}),
  };
}
