/** PR のリスクの点の形と、点が当たっているかの数え方。 */
import { type Finding, median, percent, type Run } from '../src/index.ts';

type Cell = string | number | null;
export type Band = '高' | '中' | '低';
export const BANDS: readonly Band[] = ['高', '中', '低'];
/** 割合を比べてよい、PR の本数の下限。これより少ない段には、比べた文を出さない */
const ENOUGH = 20;

/** look は、見てほしいこと。無ければ空 */
export type Reading = { score: number; look: string };

export type RiskOptions = {
  /** コメントの本文から点を読む。点のコメントでなければ null */
  read: (comment: string) => Reading | null;
  /** この点以上が「高」と「中」 */
  high: number;
  middle: number;
};

export type Scored = {
  number: number;
  title: string;
  url: string;
  state: 'merged' | 'open' | 'closed';
  merged: number | null;
  score: number;
  band: Band;
  /** 読む行（生成物などを除く） */
  lines: number;
  /** PR の CI が落ちた回数。走っていなければ null */
  fails: number | null;
  /** 入れた後の既定ブランチの CI が落ちたか。結果が無ければ null */
  brokeMain: boolean | null;
};
export type Ci = '通った' | '落ちた' | '動いている' | '結果なし';
export type Open = {
  number: number;
  title: string;
  url: string;
  draft: boolean;
  created: number;
  lines: number;
  ci: Ci;
  /** 点が無ければ null */
  score: number | null;
  look: string;
  /** 点のコメントを最後に直した後に、push があったか */
  stale: boolean;
};
export type RiskData = { scored: Scored[]; missing: number; open: Open[] };

/** 先頭のコミットの CI。1 つでも落ちていれば「落ちた」、終わっていないものがあれば「動いている」 */
export function ciOf(runs: readonly Pick<Run, 'conclusion'>[]): Ci {
  const has = (conclusion: string): boolean => runs.some((run) => run.conclusion === conclusion);
  if (has('failure') || has('timed_out')) return '落ちた';
  if (has('in_progress')) return '動いている';
  return has('success') ? '通った' : '結果なし';
}

/** まだ見なくてよい訳。いま見られるなら null */
export function holdOf({ draft, ci, score }: Pick<Open, 'draft' | 'ci' | 'score'>): string | null {
  if (draft) return '下書き';
  if (ci === '落ちた') return 'CI が落ちている';
  if (ci === '動いている') return 'CI が動いている';
  return score === null ? '点が無い' : null;
}

/** 見る順。点の高い順で、同じ点なら先に開いた方 */
export const inOrder = (open: readonly Open[]): Open[] =>
  open.toSorted((a, b) => (b.score ?? -1) - (a.score ?? -1) || a.created - b.created);

type Rate = { hit: number; all: number };
const rate = (values: readonly (boolean | null)[]): Rate => ({
  hit: values.filter((v) => v === true).length,
  all: values.filter((v) => v !== null).length,
});
export const brokeRate = (prs: readonly Scored[]): Rate => rate(prs.map((pr) => pr.brokeMain));
const failRate = (prs: readonly Scored[]): Rate =>
  rate(prs.map((pr) => (pr.fails === null ? null : pr.fails > 0)));
export const shown = ({ hit, all }: Rate): Cell =>
  all === 0 ? null : `${percent(hit, all)}%（${hit} / ${all}）`;
export const mergedOnly = (prs: readonly Scored[]): Scored[] =>
  prs.filter((pr) => pr.state === 'merged');
export const inBand = (prs: readonly Scored[], band: Band): Scored[] =>
  prs.filter((pr) => pr.band === band);

export function bandRows(prs: readonly Scored[]): Cell[][] {
  return BANDS.map((band) => {
    const own = inBand(mergedOnly(prs), band);
    return [
      band,
      own.length,
      median(own.map((pr) => pr.lines)),
      shown(failRate(own)),
      shown(brokeRate(own)),
    ];
  });
}

/** 点が高い段ほど、既定ブランチが落ちているか。本数が足りなければ、そう書く */
export function verdict(prs: readonly Scored[], branch: string): Finding {
  const of = (band: Band): Rate => brokeRate(inBand(mergedOnly(prs), band));
  const [high, low] = [of('高'), of('低')];
  const text = `${branch} の CI が落ちたのは、点が「高」の PR で ${high.hit} / ${high.all} 本、「低」で ${low.hit} / ${low.all} 本`;
  if (high.all < ENOUGH || low.all < ENOUGH)
    return {
      tone: 'thin',
      text: `${text}。どちらかが ${ENOUGH} 本に届かず、点が当たっているかはまだ言えない`,
    };
  return high.hit / high.all > low.hit / low.all
    ? { tone: 'good', text: `${text}。点が高い方がよく落ちている` }
    : { tone: 'bad', text: `${text}。点が高くても、落ちやすくはなっていない` };
}
