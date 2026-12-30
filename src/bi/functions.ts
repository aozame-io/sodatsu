/** 計算の項目の式で使える関数。 */
import { DAY, HOUR } from '../time.ts';
import type { Value, Column } from './table.ts';

export type Kind = Column['type'];
type Fn = {
  /** 書き方の見本 */
  sample: string;
  about: string;
  takes: readonly (Kind | 'any')[];
  /** 答えの種類。same は、2 つ目に渡したものと同じ */
  gives: Kind | 'same';
  unit?: string;
  /** 空の値も受け取る。省くと、どれかが空なら答えも空 */
  empties?: true;
  run: (given: readonly Value[], tz: number) => Value;
};
const num = (value: Value | undefined): number => (typeof value === 'number' ? value : 0);
const str = (value: Value | undefined): string => String(value ?? '');
const between = (unit: number) => (given: readonly Value[]) =>
  (num(given[1]) - num(given[0])) / unit;
const local = (at: Value | undefined, tz: number): Date => new Date(num(at) + tz * HOUR);
export const WEEKDAYS = ['月', '火', '水', '木', '金', '土', '日'] as const;
/** 月曜が 0 */
export const weekdayOf = (at: number, tz: number): number => (local(at, tz).getUTCDay() + 6) % 7;
export const hourOf = (at: number, tz: number): number => local(at, tz).getUTCHours();

export const FUNCTIONS: Readonly<Record<string, Fn>> = {
  if: {
    sample: 'if([行数] > 500, "大きい", "ふつう")',
    about: '条件に合えば 2 つ目、合わなければ 3 つ目',
    takes: ['flag', 'any', 'any'],
    gives: 'same',
    empties: true,
    run: ([test, yes, no]) => (test === true ? yes : no) ?? null,
  },
  fill: {
    sample: 'fill([待ち時間], 0)',
    about: '空なら、2 つ目を使う',
    takes: ['any', 'any'],
    gives: 'same',
    empties: true,
    run: ([value, other]) => value ?? other ?? null,
  },
  empty: {
    sample: 'empty([マージした時刻])',
    about: '空かどうか',
    takes: ['any'],
    gives: 'flag',
    empties: true,
    run: ([value]) => value === null,
  },
  minutes: {
    sample: 'minutes([開いた時刻], [マージした時刻])',
    about: '1 つ目から 2 つ目までの分',
    takes: ['time', 'time'],
    gives: 'number',
    unit: '分',
    run: between(60_000),
  },
  hours: {
    sample: 'hours([開いた時刻], [マージした時刻])',
    about: '1 つ目から 2 つ目までの時間',
    takes: ['time', 'time'],
    gives: 'number',
    unit: '時間',
    run: between(HOUR),
  },
  days: {
    sample: 'days([開いた時刻], [マージした時刻])',
    about: '1 つ目から 2 つ目までの日数',
    takes: ['time', 'time'],
    gives: 'number',
    unit: '日',
    run: between(DAY),
  },
  weekday: {
    sample: 'weekday([開いた時刻])',
    about: '曜日（月、火、水…）',
    takes: ['time'],
    gives: 'text',
    run: ([at], tz) => WEEKDAYS[weekdayOf(num(at), tz)] ?? null,
  },
  hour: {
    sample: 'hour([開いた時刻])',
    about: '何時か（0〜23）',
    takes: ['time'],
    gives: 'number',
    unit: '時',
    run: ([at], tz) => hourOf(num(at), tz),
  },
  has: {
    sample: 'has([題名], "fix")',
    about: '1 つ目が 2 つ目の言葉を含むか。大文字と小文字は分けない',
    takes: ['text', 'text'],
    gives: 'flag',
    run: ([text, word]) => str(text).toLowerCase().includes(str(word).toLowerCase()),
  },
  starts: {
    sample: 'starts([題名], "feat")',
    about: '1 つ目が 2 つ目の言葉で始まるか',
    takes: ['text', 'text'],
    gives: 'flag',
    run: ([text, word]) => str(text).toLowerCase().startsWith(str(word).toLowerCase()),
  },
  before: {
    sample: 'before([ブランチ], "/")',
    about: '2 つ目の言葉より前。無ければ、そのまま',
    takes: ['text', 'text'],
    gives: 'text',
    run: ([text, word]) =>
      str(word) === '' ? str(text) : (str(text).split(str(word), 1)[0] ?? ''),
  },
  join: {
    sample: 'join([種類], " ", [大きさ])',
    about: '3 つをつないで 1 つの文字にする',
    takes: ['any', 'any', 'any'],
    gives: 'text',
    run: (given) => given.map(str).join(''),
  },
  length: {
    sample: 'length([題名])',
    about: '文字の数',
    takes: ['text'],
    gives: 'number',
    unit: '文字',
    run: ([text]) => str(text).length,
  },
  round: {
    sample: 'round([行数] / 100)',
    about: '四捨五入',
    takes: ['number'],
    gives: 'number',
    run: ([value]) => Math.round(num(value)),
  },
  floor: {
    sample: 'floor([行数] / 100)',
    about: '切り捨て',
    takes: ['number'],
    gives: 'number',
    run: ([value]) => Math.floor(num(value)),
  },
  abs: {
    sample: 'abs([足した行] - [消した行])',
    about: '符号を外す',
    takes: ['number'],
    gives: 'number',
    run: ([value]) => Math.abs(num(value)),
  },
  least: {
    sample: 'least([行数], 1000)',
    about: '小さいほう',
    takes: ['number', 'number'],
    gives: 'number',
    run: ([a, b]) => Math.min(num(a), num(b)),
  },
  most: {
    sample: 'most([行数], 1)',
    about: '大きいほう',
    takes: ['number', 'number'],
    gives: 'number',
    run: ([a, b]) => Math.max(num(a), num(b)),
  },
};
