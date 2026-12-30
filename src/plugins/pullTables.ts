/** PR の表。ボードで絞ったり集計したりする。題名が入るので、内側向けだけ。人の名前は入れない。 */
import type { Table } from '../bi/table.ts';
import type { Pull } from '../github/pulls.ts';
import { round1 } from '../math.ts';
import { DAY, minutes } from '../time.ts';
import { lines } from './shared.ts';
import { type Field, tableOf } from './tabled.ts';
import type { Ci, Wait } from './waiting.ts';

export type PullFact = {
  pull: Pick<
    Pull,
    | 'number'
    | 'title'
    | 'state'
    | 'ai'
    | 'viewpoint'
    | 'weight'
    | 'created'
    | 'merged'
    | 'closed'
    | 'labels'
    | 'netFiles'
    | 'netAdditions'
    | 'netDeletions'
  >;
  url: string;
  first: boolean | null;
  /** 出した人でもボットでもない人が、レビューしたか */
  reviewed: boolean;
};
export type OpenFact = PullFact & {
  wait: Wait;
  ci: Ci;
  approved: boolean;
  /** 最後にコミットか、CI か、レビューか、コメントがあった時刻 */
  moved: number;
  /** 本文で閉じると書いた Issue の数 */
  closes: number;
};

const STATES = { merged: '入った', open: '開いている', closed: '閉じた' } as const;
const daysTo = (from: number, to: number): number | null => round1(Math.max(0, to - from) / DAY);

const NAMES: readonly Field<PullFact>[] = [
  { id: 'number', title: '番号', type: 'number', of: ({ pull }) => pull.number },
  { id: 'title', title: '題名', type: 'text', of: ({ pull }) => pull.title },
];
const KINDS: readonly Field<PullFact>[] = [
  { id: 'ai', title: 'AI が関わった', type: 'flag', of: ({ pull }) => pull.ai },
  { id: 'viewpoint', title: '種類', type: 'text', of: ({ pull }) => pull.viewpoint },
  { id: 'weight', title: '重さ', type: 'text', of: ({ pull }) => pull.weight },
];
const SIZES: readonly Field<PullFact>[] = [
  { id: 'lines', title: '変えた行', type: 'number', unit: '行', of: ({ pull }) => lines(pull) },
  {
    id: 'files',
    title: '変えたファイル',
    type: 'number',
    unit: '個',
    of: ({ pull }) => pull.netFiles,
  },
  { id: 'labels', title: 'ラベル', type: 'text', of: ({ pull }) => pull.labels.join('、') },
];
const CREATED: Field<PullFact> = {
  id: 'created',
  title: '開いた日',
  type: 'time',
  of: ({ pull }) => pull.created,
};
const URL: Field<PullFact> = { id: 'url', title: 'URL', type: 'text', of: ({ url }) => url };

const ALL: readonly Field<PullFact>[] = [
  ...NAMES,
  { id: 'state', title: '状態', type: 'text', of: ({ pull }) => STATES[pull.state] },
  ...KINDS,
  CREATED,
  { id: 'merged', title: '入った日', type: 'time', of: ({ pull }) => pull.merged },
  {
    id: 'wait',
    title: 'マージまでの時間',
    type: 'number',
    unit: '分',
    of: ({ pull }) => (pull.merged === null ? null : minutes(pull.created, pull.merged)),
  },
  ...SIZES,
  { id: 'first', title: '一発で通った', type: 'flag', of: ({ first }) => first },
  { id: 'reviewed', title: 'ほかの人がレビューした', type: 'flag', of: ({ reviewed }) => reviewed },
  URL,
];

const open = (now: number): readonly Field<OpenFact>[] => [
  ...NAMES,
  { id: 'wait', title: '待っているもの', type: 'text', of: ({ wait }) => wait },
  { id: 'ci', title: '最新のコミットの CI', type: 'text', of: ({ ci }) => ci },
  { id: 'approved', title: '承認されている', type: 'flag', of: ({ approved }) => approved },
  {
    id: 'age',
    title: '開いてから',
    type: 'number',
    unit: '日',
    of: ({ pull }) => daysTo(pull.created, now),
  },
  {
    id: 'still',
    title: '動いてから',
    type: 'number',
    unit: '日',
    of: ({ moved }) => daysTo(moved, now),
  },
  ...KINDS,
  CREATED,
  ...SIZES,
  { id: 'closes', title: '閉じる Issue', type: 'number', unit: '件', of: ({ closes }) => closes },
  URL,
];

type Move = PullFact & { at: number; what: string };
const MOVES: readonly Field<Move>[] = [
  { id: 'at', title: '日時', type: 'time', of: ({ at }) => at },
  { id: 'what', title: 'したこと', type: 'text', of: ({ what }) => what },
  ...NAMES,
  ...KINDS,
  URL,
];
const movesOf = (fact: PullFact): Move[] => {
  const { created, closed, merged } = fact.pull;
  return [
    { ...fact, at: created, what: '開いた' },
    ...(closed === null
      ? []
      : [{ ...fact, at: closed, what: merged === null ? '入れずに閉じた' : 'マージした' }]),
  ];
};

export const pullTables = (
  all: readonly PullFact[],
  waiting: readonly OpenFact[],
  now: number,
): Table[] => [
  tableOf(
    {
      id: 'pulls',
      title: 'プルリクエスト',
      about: 'PR 1 本が 1 行。期間は、開いた日で絞る。',
      time: 'created',
    },
    ALL,
    all,
  ),
  tableOf(
    {
      id: 'open-pulls',
      title: '開いているプルリクエスト',
      about: 'いま開いている PR 1 本が 1 行。レポートを作った時点の状態で、期間では絞らない。',
    },
    open(now),
    waiting,
  ),
  tableOf(
    {
      id: 'pull-moves',
      title: 'プルリクエストの動き',
      about: 'PR を開いた、マージした、入れずに閉じた、の 1 回が 1 行。',
      time: 'at',
    },
    MOVES,
    all.flatMap(movesOf),
  ),
];
