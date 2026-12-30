import { MessageIcon } from '@najimu/icons/preact';

import { changes } from '../findings.ts';
import { median, numbers, percent, round1, sum } from '../math.ts';
import { inside, type Span } from '../period.ts';
import { definePlugin, type Panel } from '../plugin.ts';
import type { Weight } from '../rules.ts';
import { type Facts, facts, type Hours, hoursOf } from './reviewed.ts';
import { perRepo, share } from './shared.ts';

type Row = {
  merged: number;
  weight: Weight;
  reviewed: boolean;
  approved: boolean;
  /** 直してほしいと言われた。レビューが無ければ null */
  sentBack: boolean | null;
  byBot: boolean;
  /** レビューできるようになってから、最初のレビューまで（時間） */
  first: number | null;
  /** 最初のレビューから、出した人が次にコミットか返事をするまで（時間） */
  reply: number | null;
  /** レビューした版の数。1 なら、1 回見ただけで済んだ */
  rounds: number | null;
  comments: number;
  /** レビューできるようになった後に足したコミット。取りこんだだけのものは除く */
  added: number;
};
/** reviewers は、人ごとの、レビューした PR の数。名前は持たない */
type Data = { rows: Row[]; reviewers: number[] };

function rowOf(
  { pull, ready, reviews, byBot, comments, replies }: Facts,
  merged: number,
  hours: Hours,
): Row {
  const first = reviews[0]?.submittedAt ?? null;
  const later = pull.commits.flatMap(({ at, merge }) =>
    at === null || merge || at > merged ? [] : [at],
  );
  // 承認して終わったレビューには、返すものが無い
  const asked = reviews[0]?.state === 'APPROVED' ? null : first;
  const answers = asked === null ? [] : [...later, ...replies].filter((at) => at > asked);
  return {
    merged,
    weight: pull.weight,
    reviewed: first !== null,
    approved: reviews.some(({ state }) => state === 'APPROVED'),
    sentBack: first === null ? null : reviews.some(({ state }) => state === 'CHANGES_REQUESTED'),
    byBot,
    first: first === null ? null : hours(ready, first),
    reply: asked === null || answers.length === 0 ? null : hours(asked, Math.min(...answers)),
    rounds: first === null ? null : new Set(reviews.map(({ sha }) => sha)).size,
    comments,
    added: later.filter((at) => at > ready).length,
  };
}

const mean = (values: readonly number[]): number | null =>
  values.length === 0 ? null : round1(sum(values) / values.length);
const middle = (values: readonly (number | null)[]): number | null =>
  round1(median(numbers(values)));
const within = (rows: readonly Row[], span: Span): Row[] =>
  rows.filter(({ merged }) => inside(merged, span));
const known = (values: readonly (number | null)[]): number => numbers(values).length;
const WEIGHTS: readonly Weight[] = ['小', '中', '大'];

const pct = (rows: readonly Row[], what: (row: Row) => boolean | null): number | null =>
  share(rows.map(what)).value;

export const review = definePlugin<Data>({
  name: 'review',
  title: 'レビュー',
  icon: MessageIcon,
  group: 'レビューと PR',
  follows: 'term',
  lead: '出した人でない人のレビューだけを数える。ボットや AI のレビューは分けて数える。',
  async collect({ repo, period }) {
    const hours = hoursOf(repo, period);
    const all = await facts(repo);
    const reviewers = Map.groupBy(
      all.flatMap(({ reviews }) => [...new Set(reviews.map(({ author }) => author.login))]),
      (login) => login,
    );
    return {
      rows: all.flatMap((one) =>
        one.pull.merged === null ? [] : [rowOf(one, one.pull.merged, hours)],
      ),
      reviewers: [...reviewers.values()].map((prs) => prs.length).toSorted((a, b) => b - a),
    };
  },
  panels({ rows, reviewers }, { period }) {
    if (rows.length === 0) return [];
    const [last, prev] = [within(rows, period.last), within(rows, period.prev)];
    const added: Panel = {
      type: 'stat',
      label: '開いた後にコミットを足した PR',
      value: pct(last, (row) => row.added > 0),
      unit: '%',
      hint: `全期間は ${pct(rows, (row) => row.added > 0) ?? '—'}%、1 本あたり ${mean(rows.map((row) => row.added)) ?? '—'} 個。取りこんだだけのコミットは除く`,
      compare: { prev: pct(prev, (row) => row.added > 0) },
    };
    const bots: Panel = {
      type: 'stat',
      label: 'ボットや AI がレビューした PR',
      value: pct(last, (row) => row.byBot),
      unit: '%',
      hint: `全期間は ${pct(rows, (row) => row.byBot) ?? '—'}%`,
      compare: { prev: pct(prev, (row) => row.byBot) },
    };
    if (rows.every(({ reviewed }) => !reviewed))
      return [
        added,
        bots,
        {
          type: 'text',
          text: `入った PR ${rows.length} 本に、ほかの人のレビューは 1 つも無い。レビューの時間や往復は出していない。`,
        },
      ];
    const total = sum(reviewers);
    return [
      {
        type: 'stat',
        label: 'ほかの人がレビューした PR',
        value: pct(last, (row) => row.reviewed),
        unit: '%',
        hint: `入った ${last.length} 本のうち。承認まで付いたのは ${pct(last, (row) => row.approved) ?? '—'}%`,
        compare: { prev: pct(prev, (row) => row.reviewed), better: 'up' },
      },
      {
        type: 'stat',
        label: '最初のレビューまで',
        value: middle(last.map((row) => row.first)),
        unit: '時間',
        hint: 'レビューできるようになってから。中央値',
        compare: { prev: middle(prev.map((row) => row.first)), better: 'down' },
      },
      {
        type: 'stat',
        label: 'レビューに返すまで',
        value: middle(last.map((row) => row.reply)),
        unit: '時間',
        hint: '最初のレビューから、出した人が次にコミットか返事をするまで。中央値。いきなり承認されたものは除く',
        compare: { prev: middle(prev.map((row) => row.reply)), better: 'down' },
      },
      {
        type: 'stat',
        label: 'レビューの往復',
        value: mean(numbers(last.map((row) => row.rounds))),
        unit: '回',
        hint: '平均。レビューした版の数で、1 なら 1 回見ただけで済んだ',
        compare: { prev: mean(numbers(prev.map((row) => row.rounds))) },
      },
      {
        type: 'stat',
        label: '直しを頼まれた PR',
        value: pct(last, (row) => row.sentBack),
        unit: '%',
        hint: 'レビューした PR のうち、Request changes が付いたもの',
        compare: { prev: pct(prev, (row) => row.sentBack) },
      },
      added,
      bots,
      {
        type: 'stat',
        label: 'いちばん多く見た人に集まった割合',
        value: percent(reviewers[0] ?? 0, total),
        unit: '%',
        hint: `全期間。入らなかった PR のレビューも数える。レビューした人は ${reviewers.length} 人。均等なら ${percent(1, reviewers.length)}%`,
      },
      {
        type: 'table',
        title: 'PR の重さごとのレビュー（全期間）',
        head: [
          '重さ',
          'PR',
          'レビューした（%）',
          '最初のレビューまで（時間）',
          '往復（平均）',
          '人のコメント（平均）',
        ],
        rows: WEIGHTS.map((weight) => {
          const mine = rows.filter((row) => row.weight === weight);
          return [
            weight,
            mine.length,
            pct(mine, (row) => row.reviewed),
            middle(mine.map((row) => row.first)),
            mean(numbers(mine.map((row) => row.rounds))),
            mean(mine.map((row) => row.comments)),
          ];
        }),
      },
    ];
  },
  overview: (all, { period }) => [
    perRepo(
      `直近${period.label}`,
      [
        'マージ',
        'レビューした（%）',
        '最初のレビューまで（時間）',
        'レビューに返すまで（時間）',
        '往復（平均）',
      ],
      all,
      (data) => {
        const rows = within(
          data.flatMap((d) => d.rows),
          period.last,
        );
        const [first, reply, rounds] = [
          rows.map((row) => row.first),
          rows.map((row) => row.reply),
          rows.map((row) => row.rounds),
        ];
        return [
          rows.length,
          [share(rows.map((row) => row.reviewed)).value, rows.length],
          [middle(first), known(first)],
          [middle(reply), known(reply)],
          [mean(numbers(rounds)), known(rounds)],
        ];
      },
    ),
  ],
  findings({ rows }, { period }) {
    // レビューを使っていないリポジトリに、毎回「比べる数が無い」と書かない
    if (rows.every(({ reviewed }) => !reviewed)) return [];
    const side = (span: Span) => share(within(rows, span).map((row) => row.reviewed));
    return changes(
      [
        {
          label: 'ほかの人がレビューした PR の割合',
          kind: 'percent',
          unit: '%',
          better: 'up',
          last: side(period.last),
          prev: side(period.prev),
        },
      ],
      period.label,
    );
  },
});
