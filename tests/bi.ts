/** 問い合わせの試験で使う、小さい表。 */
import type { Table, Value } from '../src/bi/table.ts';
import { DAY, HOUR } from '../src/time.ts';

/** 2026-12-28 は月曜 */
export const NOW = Date.UTC(2026, 11, 28, 12);
const term = {
  last: [NOW - 7 * DAY, NOW],
  prev: [NOW - 14 * DAY, NOW - 7 * DAY],
  before: 'その前の7日',
} as const;
export const context = { term: { ...term, bars: [] }, tz: 0 };

/** 番号、開いた、入った、種類、行数、一発で通った、リポジトリ */
const PULLS: Value[][] = [
  [1, -1, -0.5, '機能', 100, true, 'a/x'],
  [2, -2, -1, '機能', 300, false, 'a/x'],
  [3, -2.5, -1.5, '直し', 20, true, 'a/x'],
  [4, -4, -3, '直し', 40, null, 'a/y'],
  [5, -5, null, '文書', 5, null, 'a/y'],
  [6, -9, -8, '機能', 900, false, 'a/y'],
  [7, -10, -9, '直し', 50, true, 'a/x'],
];
const at = (days: Value): Value => (typeof days === 'number' ? NOW + days * DAY : null);
export const pulls: Table = {
  id: 'pulls',
  title: 'PR',
  about: '',
  time: 'merged',
  columns: [
    { id: 'number', title: '番号', type: 'number' },
    { id: 'created', title: '開いた時刻', type: 'time' },
    { id: 'merged', title: 'マージした時刻', type: 'time' },
    { id: 'kind', title: '種類', type: 'text' },
    { id: 'lines', title: '行数', type: 'number', unit: '行' },
    { id: 'passed', title: '一発で通った', type: 'flag' },
    { id: 'repo', title: 'リポジトリ', type: 'text' },
  ],
  rows: PULLS.map(([number = null, created = null, merged = null, ...rest]) => [
    number,
    at(created),
    at(merged),
    ...rest,
  ]),
};
/** CI の実行。PR 1 に 3 回、PR 2 に 1 回。a/y にも番号が 1 の PR の回がある */
export const runs: Table = {
  id: 'runs',
  title: 'CI',
  about: '',
  time: 'start',
  columns: [
    { id: 'start', title: '始まり', type: 'time' },
    { id: 'pull', title: 'PR の番号', type: 'number' },
    { id: 'minutes', title: '長さ', type: 'number', unit: '分' },
    { id: 'repo', title: 'リポジトリ', type: 'text' },
  ],
  rows: [
    [NOW - HOUR, 1, 10, 'a/x'],
    [NOW - 2 * HOUR, 1, 20, 'a/x'],
    [NOW - 3 * HOUR, 1, 30, 'a/x'],
    [NOW - 4 * HOUR, 2, 5, 'a/x'],
    [NOW - 5 * HOUR, 1, 99, 'a/y'],
  ],
};
