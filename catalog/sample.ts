/** カタログに出す、作り物のデータ。時刻も決めてあるので、いつ開いても同じ数字になる。ブラウザの中で作る。 */
import type { Column, Table, Value } from '../src/bi/table.ts';
import { periodOf } from '../src/period.ts';
import { DAY, HOUR } from '../src/time.ts';
import { mergeRows } from '../src/view/merge.ts';
import type { PullRow, Rows, RunRow } from '../src/view/rows.ts';
import { choicesOf, type Screen, screenOf } from '../src/view/screen.ts';
import { readView } from '../src/view/view.ts';

const TZ = 9;
export const NOW = Date.UTC(2026, 0, 30, 3);
const DAYS = 28;
/** データの始まり */
export const SINCE = NOW - DAYS * DAY;
const MINUTE = 60_000;
/** どこでも折れない、長い名前 */
export const LONG =
  'とても長い名前の付いた機能を、いくつもの画面にまたがって一度に直す変更refactor/very-long-branch-name-without-any-space';

const THINGS = ['検索', '一覧', '設定', '通知', '支払い', 'ログイン', '画像', '表'];
const KINDS = ['機能', '修正', '整理', '文書', 'テスト'];
const STATES = ['CI を待っている', 'CI が通った後の待ち', 'CI が落ちたまま'] as const;

/** 0 以上 1 未満の、いつも同じ並びの数 */
function numbers(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 48_271) % 2_147_483_647;
    return state / 2_147_483_647;
  };
}

function pullsOf(repo: string, seed: number, count: number, broken: number): PullRow[] {
  const next = numbers(seed);
  return Array.from({ length: count }, (_, i) => {
    const merged = NOW - ((count - i - 0.5) / count) * DAYS * DAY;
    const wait = Math.round(15 + next() ** 3 * 1500);
    const lines = 5 + Math.round(next() ** 2 * 900);
    const fails = next() < broken ? 1 + Math.floor(next() * 3) : 0;
    const kind = KINDS[Math.floor(next() * KINDS.length)] ?? '';
    const created = merged - wait * MINUTE;
    const parts = fails === 0 ? [0.3, 0.7] : [0.2, 0.3, 0.5];
    return {
      id: i + 1,
      repo,
      number: i + 1,
      title: i === count - 2 ? LONG : `${THINGS[i % THINGS.length]}の${kind}`,
      viewpoint: kind,
      weight: lines < 100 ? '小' : lines < 400 ? '中' : '大',
      lines,
      files: 1 + Math.floor(lines / 60),
      firstCommit: created - HOUR,
      created,
      merged,
      released: i % 5 === 4 ? null : merged + 6 * HOUR,
      wait,
      spent: parts.flatMap((part, at) => {
        const state = STATES[at];
        return state === undefined ? [] : [{ state, minutes: wait * part }];
      }),
      fails,
      brokeMain: next() < broken / 5,
      firstPass: fails === 0,
    };
  });
}

function rowsOf(repo: string, seed: number, count: number, broken: number): Rows {
  const pulls = pullsOf(repo, seed, count, broken);
  const next = numbers(seed + 1);
  const run = (start: number, ok: boolean, pull: number): RunRow => ({
    repo,
    start,
    minutes: 4 + Math.round(next() * 8),
    ok,
    once: ok,
    pull,
  });
  return {
    repo,
    branch: 'main',
    now: NOW,
    tz: TZ,
    first: SINCE,
    pulls,
    pullRuns: pulls.map((pr) => run(pr.created, pr.fails === 0, pr.id)),
    mainRuns: pulls.map((pr) => run(pr.merged, pr.brokeMain !== true, pr.id)),
    red: pulls.flatMap((pr) =>
      pr.brokeMain === true ? [{ repo, from: pr.merged, to: pr.merged + 2 * HOUR }] : [],
    ),
    releases: Array.from({ length: 7 }, (_, i) => ({ repo, at: NOW - (i * 4 + 1) * DAY })),
    direct: [
      { repo, sha: `${seed}a`, title: '誤字を直す', at: NOW - 5 * HOUR, broke: false },
      { repo, sha: `${seed}b`, title: '設定を急いで戻す', at: NOW - 2 * DAY, broke: true },
    ],
  };
}

type Field = Column & { of: (pull: PullRow) => Value };
const COMMON: readonly Field[] = [
  { id: 'number', title: '番号', type: 'number', of: (pr) => pr.number },
  { id: 'title', title: '題名', type: 'text', of: (pr) => pr.title },
  { id: 'kind', title: '種類', type: 'text', of: (pr) => pr.viewpoint },
];
const URL: Field = {
  id: 'url',
  title: 'URL',
  type: 'text',
  of: (pr) => `https://github.com/${pr.repo}/pull/${pr.number}`,
};
// 列の id は、本物の表（src/plugins/pullTables.ts）とそろえる
const PULLS: readonly Field[] = [
  ...COMMON,
  { id: 'created', title: '開いた日', type: 'time', of: (pr) => pr.created },
  { id: 'merged', title: '入った日', type: 'time', of: (pr) => pr.merged },
  { id: 'wait', title: 'マージまでの時間', type: 'number', unit: '分', of: (pr) => pr.wait },
  { id: 'lines', title: '変えた行数', type: 'number', unit: '行', of: (pr) => pr.lines },
  { id: 'files', title: 'ファイルの数', type: 'number', of: (pr) => pr.files },
  { id: 'first', title: '一発で通った', type: 'flag', of: (pr) => pr.firstPass },
  URL,
];
const MOVES: readonly Field[] = [
  { id: 'at', title: '日時', type: 'time', of: (pr) => pr.merged },
  { id: 'what', title: 'したこと', type: 'text', of: () => 'マージした' },
  ...COMMON,
  URL,
];
const tableOf = (
  about: Omit<Table, 'columns' | 'rows'>,
  fields: readonly Field[],
  pulls: readonly PullRow[],
): Table => ({
  ...about,
  link: 'url',
  columns: fields.map(({ of: _of, ...column }) => column),
  rows: pulls.map((pull) => fields.map(({ of }) => of(pull))),
});
const tablesOf = (pulls: readonly PullRow[]): Table[] => [
  tableOf(
    { id: 'pulls', title: 'プルリクエスト', about: 'PR 1 本が 1 行。', time: 'created' },
    PULLS,
    pulls,
  ),
  tableOf(
    { id: 'pull-moves', title: 'プルリクエストの動き', about: '動き 1 回が 1 行。', time: 'at' },
    MOVES,
    pulls,
  ),
];

const period = periodOf(NOW, TZ, 'day');
const choices = {
  ...choicesOf(period, true, [], SINCE),
  // 「どこで時間がかかったか」は、この節があるレポートでだけ出る
  shown: ['stalls'],
};
const view = readView({ goals: { wait: 120, firstPass: 80 } }, choices);
const screenFor = (rows: Rows, tables = tablesOf(rows.pulls)): Screen =>
  screenOf(rows, period, view, choices, {}, [], 0, [], tables);

const SHOP = rowsOf('demo/shop', 11, 90, 0.35);
const ALL = [SHOP, rowsOf('demo/api', 23, 60, 0.2), rowsOf('demo/design-system', 37, 25, 0.05)];
const NOTHING: Rows = {
  ...SHOP,
  pulls: [],
  pullRuns: [],
  mainRuns: [],
  red: [],
  releases: [],
  direct: [],
};

function overview(): Screen {
  const many = { ...choices, many: true };
  const whole = readView({ goals: { wait: 120 } }, many);
  const members = ALL.map((rows) => ({
    ...screenOf(rows, period, whole, { ...choices, rows: false }, {}, [], 0),
    repo: rows.repo ?? '',
  }));
  const rows = mergeRows(ALL);
  const named = tablesOf(rows.pulls).map((table) => ({
    ...table,
    columns: [{ id: 'repo', title: 'リポジトリ', type: 'text' as const }, ...table.columns],
    rows: table.rows.map((row, i) => [rows.pulls[i]?.repo ?? '', ...row]),
  }));
  return screenOf(rows, period, whole, many, {}, [], 0, members, named);
}

/** 部品を置く画面。one は 1 つのリポジトリ、many はまとめのページ、empty は PR がまだ無いリポジトリ */
export const SCREENS = {
  one: screenFor(SHOP),
  many: overview(),
  empty: screenFor(NOTHING),
};
export type Sample = keyof typeof SCREENS;
export const LINKS = {
  home: '#',
  repos: ALL.map(({ repo }) => ({ name: repo ?? '', href: '#' })),
};

export const PULLS_TABLE = SCREENS.one.tables[0] ?? {
  id: '',
  title: '',
  about: '',
  columns: [],
  rows: [],
};
