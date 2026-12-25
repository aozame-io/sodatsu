/**
 * PR に付いているリスクの点（0〜1）から、次に見る PR を並べる。点が当たっているかを、実際の CI の結果でも確かめる。試作。
 *
 * 点は作らない。PR のコメントに書いてある点を `read` で読む。点の付け方はチームごとに違うので、読み方は使う人が渡す。
 */
import { type ComponentChild, h } from 'preact';

import {
  definePlugin,
  type Finding,
  median,
  percent,
  type Plugin,
  type Run,
  sum,
} from '../src/index.ts';

type Cell = string | number | null;
export type Band = '高' | '中' | '低';
const BANDS: readonly Band[] = ['高', '中', '低'];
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
const brokeRate = (prs: readonly Scored[]): Rate => rate(prs.map((pr) => pr.brokeMain));
const failRate = (prs: readonly Scored[]): Rate =>
  rate(prs.map((pr) => (pr.fails === null ? null : pr.fails > 0)));
const shown = ({ hit, all }: Rate): Cell =>
  all === 0 ? null : `${percent(hit, all)}%（${hit} / ${all}）`;
const mergedOnly = (prs: readonly Scored[]): Scored[] => prs.filter((pr) => pr.state === 'merged');
const inBand = (prs: readonly Scored[], band: Band): Scored[] =>
  prs.filter((pr) => pr.band === band);

function bandRows(prs: readonly Scored[]): Cell[][] {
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

const W = 720;
const H = 240;
const LEFT = 56;
const FLOOR = H - 26;

const y = (score: number): number => 10 + (1 - score) * (FLOOR - 10);

/** 横がマージした時刻、縦が点。既定ブランチが落ちた PR は、色と形（×）で分ける */
function dots(
  prs: readonly Scored[],
  { high, middle }: RiskOptions,
  branch: string,
  tz: number,
): ComponentChild {
  const known = prs.flatMap((pr) => (pr.merged === null ? [] : [{ ...pr, merged: pr.merged }]));
  if (known.length === 0) return h('p', null, '点の付いた、マージ済みの PR がまだ無い');
  const from = Math.min(...known.map((pr) => pr.merged));
  const span = Math.max(1, Math.max(...known.map((pr) => pr.merged)) - from);
  const x = (at: number): number => LEFT + 10 + ((at - from) / span) * (W - LEFT - 20);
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
      const result = broke
        ? `${branch} の CI が落ちた`
        : pr.brokeMain === null
          ? '結果なし'
          : '通った';
      return h(
        'g',
        { 'data-tip': `#${pr.number} ${pr.title}: ${pr.score.toFixed(2)}、${result}` },
        broke
          ? h('path', {
              d: `M${cx - 5},${cy - 5}l10,10m0,-10l-10,10`,
              style: 'stroke:var(--soroe-danger);stroke-width:3;stroke-linecap:round',
            })
          : h('circle', {
              cx,
              cy,
              r: 4,
              style: 'fill:var(--soroe-accent);fill-opacity:.45;stroke:var(--soroe-surface)',
            }),
        h('circle', { cx, cy, r: 11, style: 'fill:transparent' }),
      );
    });
  return h(
    'div',
    { class: 'chart' },
    h(
      'p',
      null,
      h('span', { style: 'color:var(--soroe-accent)' }, '●'),
      ` ${branch} の CI が通った・結果なし　`,
      h('strong', { style: 'color:var(--soroe-danger)' }, '✕'),
      ` ${branch} の CI が落ちた`,
    ),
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

const waited = (from: number, now: number): string => {
  const hours = (now - from) / 3_600_000;
  return hours < 1
    ? '1 時間以内'
    : hours < 48
      ? `${Math.floor(hours)} 時間前から`
      : `${Math.floor(hours / 24)} 日前から`;
};

function next(all: readonly Open[], bandOf: (score: number) => Band, now: number): ComponentChild {
  const open = inOrder(all);
  const link = (pr: Open): ComponentChild => h('a', { href: pr.url }, `#${pr.number} ${pr.title}`);
  const facts = (pr: Open): string =>
    [
      `${pr.lines.toLocaleString('ja-JP')} 行`,
      waited(pr.created, now),
      ...(pr.ci === '結果なし' ? ['CI の結果なし'] : []),
      ...(pr.stale ? ['点を付けた後に push がある'] : []),
    ].join('、');
  const mark = (pr: Open): string =>
    pr.score === null ? '' : `${bandOf(pr.score)} ${pr.score.toFixed(2)} `;
  const ready = open.filter((pr) => holdOf(pr) === null);
  const held = open.filter((pr) => holdOf(pr) !== null);
  return h(
    'div',
    null,
    ready.length === 0
      ? h('p', null, 'いま見られる PR は無い')
      : h(
          'ol',
          { class: 'findings' },
          ready.map((pr) =>
            h(
              'li',
              { style: 'margin-block-end:var(--soroe-space-s)' },
              h('strong', null, mark(pr)),
              link(pr),
              `（${facts(pr)}）`,
              pr.look === '' ? null : h('div', null, `見てほしいこと: ${pr.look}`),
            ),
          ),
        ),
    held.length === 0
      ? null
      : [
          h('p', null, h('strong', null, 'まだ見なくてよいか、点が無い PR')),
          h(
            'ul',
            { class: 'findings' },
            held.map((pr) =>
              h('li', null, `${holdOf(pr)}: ${mark(pr)}`, link(pr), `（${facts(pr)}）`),
            ),
          ),
        ],
  );
}

type Comment = { body?: string; issue_url: string; updated_at: string };
type OpenRow = { number: number; draft?: boolean; head: { sha: string } };

export function prRisk(options: RiskOptions): Plugin<RiskData> {
  const bandOf = (score: number): Band =>
    score >= options.high ? '高' : score >= options.middle ? '中' : '低';
  return definePlugin<RiskData>({
    name: 'pr-risk',
    title: 'PR のリスク（試作）',
    lead: 'PR のコメントに付いている点を集めたもの。点は後から書き換えられるので、読んだ時点の値。',
    async collect({ repo }) {
      const scores = new Map<number, Reading & { at: number }>();
      // oxlint-disable-next-line no-restricted-syntax -- 短いページが来るまで、次のページを読む
      for (let page = 1; ; page += 1) {
        // oxlint-disable-next-line no-await-in-loop -- 上と同じ
        const got = await repo.api(
          `issues/comments?sort=created&direction=asc&per_page=100&page=${page}`,
        );
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- GitHub の答えの形。使う列だけを書いてある
        const rows = got as Comment[];
        rows.forEach(({ body, issue_url, updated_at }) => {
          const reading = options.read(body ?? '');
          // 同じ PR に 2 つあれば、新しい方
          if (reading !== null)
            scores.set(Number(issue_url.split('/').at(-1)), {
              ...reading,
              at: Date.parse(updated_at),
            });
        });
        if (rows.length < 100) break;
      }
      const [pulls, checks] = [await repo.pulls(), await repo.checks()];
      const first = Math.min(...scores.keys());
      const scored = pulls.flatMap((pr): Scored[] => {
        const score = scores.get(pr.number)?.score;
        if (score === undefined) return [];
        const { number, title, state, merged } = pr;
        const { fails, brokeMain } = checks.get(number) ?? { fails: null, brokeMain: null };
        const url = `https://github.com/${repo.name}/pull/${number}`;
        return [
          {
            number,
            title,
            url,
            state,
            merged,
            score,
            band: bandOf(score),
            lines: pr.netAdditions + pr.netDeletions,
            fails,
            brokeMain,
          },
        ];
      });
      // 点を付け始める前の PR は、付け忘れに数えない
      const missing = pulls.filter(
        (pr) => pr.number >= first && pr.state !== 'closed' && !scores.has(pr.number),
      );

      const byNumber = new Map(pulls.map((pr) => [pr.number, pr]));
      const runs = await repo.pullRuns();
      const opened = await repo.api('pulls?state=open&per_page=100');
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- 上と同じ
      const rows = opened as OpenRow[];
      const open = rows.flatMap(({ number, draft, head }): Open[] => {
        const pr = byNumber.get(number);
        if (pr === undefined) return [];
        const own = runs.filter((run) => run.sha === head.sha);
        const got = scores.get(number);
        return [
          {
            number,
            title: pr.title,
            url: `https://github.com/${repo.name}/pull/${number}`,
            draft: draft === true,
            created: pr.created,
            lines: pr.netAdditions + pr.netDeletions,
            ci: ciOf(own),
            score: got?.score ?? null,
            look: got?.look ?? '',
            stale: got !== undefined && own.some((run) => run.start > got.at),
          },
        ];
      });
      return { scored, missing: missing.length, open };
    },
    panels({ scored, missing, open }, { repo, period }) {
      const merged = mergedOnly(scored);
      const middle = median(scored.map((pr) => pr.score));
      const highs = inBand(merged, '高');
      const steps = Array.from({ length: 10 }, (_, i) => ({
        label: `${(i / 10).toFixed(1)}〜`,
        value: scored.filter((pr) => Math.min(9, Math.floor(pr.score * 10 + 1e-9)) === i).length,
      }));
      return [
        { type: 'html', title: '次に見る PR', node: next(open, bandOf, period.now) },
        {
          type: 'text',
          text: 'CI が通っていて点の付いた PR を、点の高い順に並べた。同じ点なら、先に開いた方が上。このレポートを作った時点のもので、その後の push は入っていない。',
        },
        {
          type: 'stat',
          label: '点の付いた PR',
          value: scored.length,
          unit: '本',
          hint: `付け始めてから、付いていないのは ${missing} 本`,
        },
        {
          type: 'stat',
          label: '「高」でマージした PR',
          value: highs.length,
          unit: '本',
          hint: `点の付いたマージ済み ${merged.length} 本のうち`,
        },
        {
          type: 'stat',
          label: '点の中央値',
          value: middle === null ? null : middle.toFixed(2),
          hint: '0〜1。開いている PR も含む',
        },
        {
          type: 'html',
          title: `点と、入れた後の ${repo.branch} の CI`,
          node: dots(merged, options, repo.branch, period.tz),
        },
        {
          type: 'table',
          title: '点は当たっているか',
          head: [
            '段',
            'マージした PR',
            '行の中央値',
            'PR の CI が落ちた',
            `${repo.branch} の CI が落ちた`,
          ],
          rows: bandRows(scored),
        },
        {
          type: 'text',
          text: `${verdict(scored, repo.branch).text}。落ちた回には、試験の不安定さや CI の環境が原因のものも入る。`,
        },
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
      {
        type: 'text',
        text: `合わせて ${sum(all.map(({ data }) => data.scored.length))} 本。点の付け方がリポジトリで違うと、段は比べられない。`,
      },
    ],
  });
}
