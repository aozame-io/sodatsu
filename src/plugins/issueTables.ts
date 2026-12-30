/** Issue の表。ボードで絞ったり集計したりする。題名が入るので、内側向けだけ。人の名前は入れない。 */
import type { Table } from '../bi/table.ts';
import { round1 } from '../math.ts';
import { DAY, HOUR } from '../time.ts';
import type { IssueRow } from './issueStates.ts';
import { type Field, tableOf } from './tabled.ts';

export const NO_LABEL = 'ラベル無し';
/** 開いている間も、閉じた訳も入る */
const REASONS: Readonly<Record<string, string>> = {
  not_planned: 'やらない',
  duplicate: 'ほかと同じ',
};

const daysTo = (from: number, to: number): number | null => round1(Math.max(0, to - from) / DAY);

const NAMES: readonly Field<IssueRow>[] = [
  { id: 'number', title: '番号', type: 'number', of: ({ number }) => number },
  { id: 'title', title: '題名', type: 'text', of: ({ title }) => title },
];
const CREATED: Field<IssueRow> = {
  id: 'created',
  title: '開いた日',
  type: 'time',
  of: ({ created }) => created,
};
/** 返事があったか。会話を全部は読めていなければ、無いとは言わない */
const ABOUT: readonly Field<IssueRow>[] = [
  {
    id: 'answered',
    title: '返事がある',
    type: 'flag',
    of: ({ replied, partly }) => (replied === null ? (partly ? null : false) : true),
  },
  {
    id: 'reply',
    title: '最初の返事まで',
    type: 'number',
    unit: '時間',
    of: ({ created, replied, partly }) =>
      replied === null || partly ? null : round1(Math.max(0, replied - created) / HOUR),
  },
  { id: 'comments', title: 'コメント', type: 'number', unit: '件', of: ({ comments }) => comments },
  { id: 'labels', title: 'ラベル', type: 'text', of: ({ labels }) => labels.join('、') },
  { id: 'assigned', title: '担当が決まっている', type: 'flag', of: ({ assigned }) => assigned },
];
const URL: Field<IssueRow> = { id: 'url', title: 'URL', type: 'text', of: ({ url }) => url };

const ALL: readonly Field<IssueRow>[] = [
  ...NAMES,
  {
    id: 'state',
    title: '状態',
    type: 'text',
    of: ({ closed }) => (closed === null ? '開いている' : '閉じた'),
  },
  {
    id: 'reason',
    title: '閉じた訳',
    type: 'text',
    of: ({ closed, reason }) => (closed === null ? null : (REASONS[reason ?? ''] ?? '終わった')),
  },
  CREATED,
  { id: 'closed', title: '閉じた日', type: 'time', of: ({ closed }) => closed },
  {
    id: 'wait',
    title: '閉じるまで',
    type: 'number',
    unit: '日',
    of: ({ created, closed }) => (closed === null ? null : daysTo(created, closed)),
  },
  ...ABOUT,
  URL,
];

const open = (now: number): readonly Field<IssueRow>[] => [
  ...NAMES,
  {
    id: 'age',
    title: '開いてから',
    type: 'number',
    unit: '日',
    of: ({ created }) => daysTo(created, now),
  },
  {
    id: 'still',
    title: '動いてから',
    type: 'number',
    unit: '日',
    of: ({ updated }) => daysTo(updated, now),
  },
  {
    id: 'pulls',
    title: '直す PR（開いているもの）',
    type: 'number',
    unit: '本',
    of: ({ pulls }) => pulls,
  },
  CREATED,
  ...ABOUT,
  URL,
];

type Move = IssueRow & { at: number; what: string };
const MOVES: readonly Field<Move>[] = [
  { id: 'at', title: '日時', type: 'time', of: ({ at }) => at },
  { id: 'what', title: 'したこと', type: 'text', of: ({ what }) => what },
  ...NAMES,
  URL,
];
type Labeled = IssueRow & { label: string };
const LABELS: readonly Field<Labeled>[] = [
  { id: 'label', title: 'ラベル', type: 'text', of: ({ label }) => label },
  ...NAMES,
  CREATED,
  URL,
];

export function issueTables(rows: readonly IssueRow[], now: number): Table[] {
  const waiting = rows.filter(({ closed }) => closed === null);
  return [
    tableOf(
      {
        id: 'issues',
        title: 'Issue',
        about: 'Issue 1 件が 1 行。PR は入らない。期間は、開いた日で絞る。',
        time: 'created',
      },
      ALL,
      rows,
    ),
    tableOf(
      {
        id: 'open-issues',
        title: '開いている Issue',
        about: 'いま開いている Issue 1 件が 1 行。レポートを作った時点の状態で、期間では絞らない。',
      },
      open(now),
      waiting,
    ),
    tableOf(
      {
        id: 'issue-moves',
        title: 'Issue の動き',
        about: 'Issue を開いた、閉じた、の 1 回が 1 行。開き直したものは、最後に閉じた 1 回だけ。',
        time: 'at',
      },
      MOVES,
      rows.flatMap((row): Move[] => [
        { ...row, at: row.created, what: '開いた' },
        ...(row.closed === null ? [] : [{ ...row, at: row.closed, what: '閉じた' }]),
      ]),
    ),
    tableOf(
      {
        id: 'issue-labels',
        title: '開いている Issue のラベル',
        about: '開いている Issue とラベルの組が 1 行。ラベルが 2 つある Issue は、2 行になる。',
      },
      LABELS,
      waiting.flatMap((row): Labeled[] =>
        (row.labels.length === 0 ? [NO_LABEL] : row.labels).map((label) => ({ ...row, label })),
      ),
    ),
  ];
}
