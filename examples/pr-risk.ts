/**
 * PR に付いているリスクの点（0〜1）を集めて、実際の CI の結果と並べるプラグイン。試作。
 *
 * 点は作らない。PR のコメントに書いてある点を `read` で読む。点の付け方はチームごとに違うので、読み方は使う人が渡す。
 */
import { type ComponentChild, h } from 'preact';

import { definePlugin, type Finding, median, percent, type Plugin, type Pull, type Run, sum } from '../src/index.ts';

type Cell = string | number | null;
export type Band = '高' | '中' | '低';
const BANDS: readonly Band[] = ['高', '中', '低'];
/** 割合を比べてよい、PR の本数の下限。これより少ない段には、比べた文を出さない */
const ENOUGH = 20;

export type RiskOptions = {
  /** コメントの本文から点を読む。点のコメントでなければ null */
  read: (comment: string) => number | null;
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
export type RiskData = { scored: Scored[]; missing: number };

/**
 * PR ごとの、CI が落ちた回数。同じコミットが 2 つ以上の PR に入ることがあるので、その回が走ったときに開いていた PR に結ぶ。
 * それでも 2 つ以上あれば、先に出した方。結果の出た回が無い PR は入らない
 */
export function failsOf(
  pulls: readonly Pick<Pull, 'number' | 'shas' | 'created' | 'merged'>[],
  runs: readonly Pick<Run, 'sha' | 'start' | 'conclusion'>[],
): Map<number, number> {
  const out = new Map<number, number>();
  for (const { sha, start, conclusion } of runs) {
    if (conclusion !== 'success' && conclusion !== 'failure') continue;
    // PR を開いた時刻と、最初の回の時刻は、秒の単位で前後する
    const pr = pulls.find(
      (p) => p.shas.includes(sha) && p.created <= start + 60_000 && start <= (p.merged ?? Infinity),
    );
    if (pr !== undefined) out.set(pr.number, (out.get(pr.number) ?? 0) + (conclusion === 'failure' ? 1 : 0));
  }
  return out;
}

type Rate = { hit: number; all: number };
const rate = (values: readonly (boolean | null)[]): Rate => ({
  hit: values.filter((v) => v === true).length,
  all: values.filter((v) => v !== null).length,
});
const brokeRate = (prs: readonly Scored[]): Rate => rate(prs.map((pr) => pr.brokeMain));
const failRate = (prs: readonly Scored[]): Rate =>
  rate(prs.map((pr) => (pr.fails === null ? null : pr.fails > 0)));
const shown = ({ hit, all }: Rate): Cell => (all === 0 ? null : `${percent(hit, all)}%（${hit} / ${all}）`);
const mergedOnly = (prs: readonly Scored[]): Scored[] => prs.filter((pr) => pr.state === 'merged');
const inBand = (prs: readonly Scored[], band: Band): Scored[] => prs.filter((pr) => pr.band === band);

function bandRows(prs: readonly Scored[]): Cell[][] {
  return BANDS.map((band) => {
    const own = inBand(mergedOnly(prs), band);
    return [band, own.length, median(own.map((pr) => pr.lines)), shown(failRate(own)), shown(brokeRate(own))];
  });
}

/** 点が高い段ほど、既定ブランチが落ちているか。本数が足りなければ、そう書く */
export function verdict(prs: readonly Scored[], branch: string): Finding {
  const of = (band: Band): Rate => brokeRate(inBand(mergedOnly(prs), band));
  const [high, low] = [of('高'), of('低')];
  const text = `${branch} の CI が落ちたのは、点が「高」の PR で ${high.hit} / ${high.all} 本、「低」で ${low.hit} / ${low.all} 本`;
  if (high.all < ENOUGH || low.all < ENOUGH)
    return { tone: 'thin', text: `${text}。どちらかが ${ENOUGH} 本に届かず、点が当たっているかはまだ言えない` };
  return high.hit / high.all > low.hit / low.all
    ? { tone: 'good', text: `${text}。点が高い方がよく落ちている` }
    : { tone: 'bad', text: `${text}。点が高くても、落ちやすくはなっていない` };
}

const W = 720;
const H = 240;
const LEFT = 56;
const FLOOR = H - 26;

/** 横がマージした時刻、縦が点。既定ブランチが落ちた PR は、色と形（×）で分ける */
function dots(prs: readonly Scored[], { high, middle }: RiskOptions, branch: string, tz: number): ComponentChild {
  const known = prs.flatMap((pr) => (pr.merged === null ? [] : [{ ...pr, merged: pr.merged }]));
  if (known.length === 0) return h('p', null, '点の付いた、マージ済みの PR がまだ無い');
  const from = Math.min(...known.map((pr) => pr.merged));
  const span = Math.max(1, Math.max(...known.map((pr) => pr.merged)) - from);
  const x = (at: number): number => LEFT + 10 + ((at - from) / span) * (W - LEFT - 20);
  const y = (score: number): number => 10 + (1 - score) * (FLOOR - 10);
  const when = (at: number): string => {
    const iso = new Date(at + tz * 3_600_000).toISOString();
    return `${iso.slice(5, 10).replace('-', '/')} ${iso.slice(11, 16)}`;
  };
  const guide = (score: number, label: string): ComponentChild => [
    h('line', { x1: LEFT, x2: W, y1: y(score), y2: y(score), class: 'grid' }),
    h('text', { x: LEFT - 6, y: y(score) + 4, 'text-anchor': 'end' }, label),
  ];
  // 落ちた PR を後から描いて、重なっても見えるようにする
  const marks = known
    .toSorted((a, b) => Number(a.brokeMain === true) - Number(b.brokeMain === true))
    .map((pr) => {
      const [cx, cy] = [x(pr.merged), y(pr.score)];
      const broke = pr.brokeMain === true;
      const result = broke ? `${branch} の CI が落ちた` : pr.brokeMain === null ? '結果なし' : '通った';
      return h(
        'g',
        { 'data-tip': `#${pr.number} ${pr.title}: ${pr.score.toFixed(2)}、${result}` },
        broke
          ? h('path', { d: `M${cx - 5},${cy - 5}l10,10m0,-10l-10,10`, style: 'stroke:var(--soroe-danger);stroke-width:3;stroke-linecap:round' })
          : h('circle', { cx, cy, r: 4, style: 'fill:var(--soroe-accent);fill-opacity:.45;stroke:var(--soroe-surface)' }),
        h('circle', { cx, cy, r: 11, style: 'fill:transparent' }),
      );
    });
  return h(
    'div',
    { class: 'chart' },
    h('p', null, h('span', { style: 'color:var(--soroe-accent)' }, '●'), ` ${branch} の CI が通った・結果なし　`, h('strong', { style: 'color:var(--soroe-danger)' }, '✕'), ` ${branch} の CI が落ちた`),
    h(
      'svg',
      { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': 'PR ごとの点と、マージした時刻' },
      guide(0, '0'),
      guide(middle, `中 ${middle}`),
      guide(high, `高 ${high}`),
      guide(1, '1'),
      marks,
      h('text', { x: LEFT, y: H - 6 }, when(from)),
      h('text', { x: W, y: H - 6, 'text-anchor': 'end' }, when(from + span)),
    ),
  );
}

function waiting(prs: readonly Scored[]): ComponentChild {
  const open = prs.filter((pr) => pr.state === 'open').toSorted((a, b) => b.score - a.score);
  if (open.length === 0) return h('p', null, '点の付いた、開いている PR は無い');
  return h(
    'ul',
    { class: 'findings' },
    open.map((pr) =>
      h('li', null, h('strong', null, `${pr.band} ${pr.score.toFixed(2)} `), h('a', { href: pr.url }, `#${pr.number} ${pr.title}`), `（${pr.lines.toLocaleString('ja-JP')} 行）`),
    ),
  );
}

type Comment = { body?: string; issue_url: string };

export const prRisk = (options: RiskOptions): Plugin<RiskData> =>
  definePlugin<RiskData>({
    name: 'pr-risk',
    title: 'PR のリスク（試作）',
    lead: 'PR のコメントに付いている点を集めたもの。点は後から書き換えられるので、読んだ時点の値。',
    async collect({ repo }) {
      const scores = new Map<number, number>();
      for (let page = 1; ; page += 1) {
        const rows = (await repo.api(`issues/comments?sort=created&direction=asc&per_page=100&page=${page}`)) as Comment[];
        for (const { body, issue_url } of rows) {
          const score = options.read(body ?? '');
          // 同じ PR に 2 つあれば、新しい方
          if (score !== null) scores.set(Number(issue_url.split('/').at(-1)), score);
        }
        if (rows.length < 100) break;
      }
      const [pulls, checks] = [await repo.pulls(), await repo.checks()];
      const fails = failsOf(pulls, await repo.pullRuns());
      const first = Math.min(...scores.keys());
      const scored = pulls.flatMap((pr): Scored[] => {
        const score = scores.get(pr.number);
        if (score === undefined) return [];
        const { number, title, state, merged } = pr;
        const band = score >= options.high ? '高' : score >= options.middle ? '中' : '低';
        const url = `https://github.com/${repo.name}/pull/${number}`;
        return [{ number, title, url, state, merged, score, band, lines: pr.netAdditions + pr.netDeletions, fails: fails.get(number) ?? null, brokeMain: checks.get(number)?.brokeMain ?? null }];
      });
      // 点を付け始める前の PR は、付け忘れに数えない
      const missing = pulls.filter((pr) => pr.number >= first && pr.state !== 'closed' && !scores.has(pr.number));
      return { scored, missing: missing.length };
    },
    panels({ scored, missing }, { repo, period }) {
      const merged = mergedOnly(scored);
      const middle = median(scored.map((pr) => pr.score));
      const highs = inBand(merged, '高');
      const steps = Array.from({ length: 10 }, (_, i) => ({
        label: `${(i / 10).toFixed(1)}〜`,
        value: scored.filter((pr) => Math.min(9, Math.floor(pr.score * 10 + 1e-9)) === i).length,
      }));
      return [
        { type: 'stat', label: '点の付いた PR', value: scored.length, unit: '本', hint: `付け始めてから、付いていないのは ${missing} 本` },
        { type: 'stat', label: '「高」でマージした PR', value: highs.length, unit: '本', hint: `点の付いたマージ済み ${merged.length} 本のうち` },
        { type: 'stat', label: '点の中央値', value: middle === null ? null : middle.toFixed(2), hint: '0〜1。開いている PR も含む' },
        { type: 'html', title: 'いま開いている PR（点の高い順）', node: waiting(scored) },
        { type: 'html', title: `点と、入れた後の ${repo.branch} の CI`, node: dots(merged, options, repo.branch, period.tz) },
        {
          type: 'table',
          title: '点は当たっているか',
          head: ['段', 'マージした PR', '行の中央値', 'PR の CI が落ちた', `${repo.branch} の CI が落ちた`],
          rows: bandRows(scored),
        },
        { type: 'text', text: `${verdict(scored, repo.branch).text}。落ちた回には、試験の不安定さや CI の環境が原因のものも入る。` },
        { type: 'bars', title: '点の散らばり', unit: '本', points: steps },
      ];
    },
    findings: ({ scored }, { repo }) => (scored.length === 0 ? [] : [verdict(scored, repo.branch)]),
    overview: (all) => [
      {
        type: 'table',
        title: 'PR のリスク（全期間）',
        head: ['リポジトリ', '点の付いた PR', '高', '中', '低', '既定ブランチの CI が落ちた'],
        rows: all.map(({ repo, data }) => [
          repo,
          data.scored.length,
          ...BANDS.map((band) => inBand(data.scored, band).length),
          shown(brokeRate(mergedOnly(data.scored))),
        ]),
      },
      { type: 'text', text: `合わせて ${sum(all.map(({ data }) => data.scored.length))} 本。点の付け方がリポジトリで違うと、段は比べられない。` },
    ],
  });
