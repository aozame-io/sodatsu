/** 答えを描くところ。整え方、見せ方の合う合わない、書き出し、文章のパネル。 */
import { expect, test } from 'bun:test';

import { UiProvider } from '@najimu/ui/preact';
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';

import type { Answer } from '../src/bi/answer.ts';
import { csvOf, fileName, jsonOf, markdownOf, rawSheet, sheetOf, tsvOf } from '../src/bi/files.ts';
import { type LookId, lookOf, LOOKS, seenOf } from '../src/bi/look.ts';
import {
  arranged,
  averageOf,
  canAdd,
  fewSeries,
  headline,
  linked,
  stepOf,
  trendOf,
  writerOf,
} from '../src/bi/shape.ts';
import { levelOf, styleFrom } from '../src/bi/style.ts';
import type { Table } from '../src/bi/table.ts';
import { blocksOf, wordsOf } from '../src/bi/words.ts';
import { Look } from '../src/client/looks.tsx';
import { TextPanel } from '../src/client/textPanel.tsx';
import { must } from './must.ts';

const COUNT = { measure: { how: 'count' } };
const MEDIAN = { measure: { how: 'median', column: 'wait' } };
const table: Table = {
  id: 'pulls',
  title: 'PR',
  about: '',
  columns: [
    { id: 'title', title: '題名', type: 'text' },
    { id: 'wait', title: '待ち', type: 'number', unit: '分' },
    { id: 'at', title: 'マージ', type: 'time' },
  ],
  rows: [
    ['a', 10, 0],
    ['=1+1', 20, 86_400_000],
    ['c', null, null],
  ],
};
type Given = { names: string[]; series: Record<string, (number | null)[]>; unit?: string };
const answerOf = ({ names, series, unit = '本' }: Given): Answer => ({
  unit,
  by: { id: 'kind', title: '種類', type: 'text' },
  groups: names.map((label) => ({ value: label, label })),
  series: Object.entries(series).map(([label, values]) => ({
    label,
    values,
    rows: values.map((_, i) => [i]),
  })),
  count: names.length,
  from: table,
  notes: [],
});
const kinds = answerOf({ names: ['x', 'y', 'z'], series: { 全体: [1, 5, 3] } });
const draw = (look: LookId, answer: Answer, query = COUNT, style = {}): string =>
  renderToString(
    h(
      UiProvider,
      { locale: 'ja-JP' },
      h(Look, { look, answer, query, style, title: '題', source: { table } }),
    ),
  );

test('あふれた分は、足せる数字のときだけ「そのほか」に足す', () => {
  const cut = { order: 'large', top: 1 } as const;
  const added = arranged(kinds, cut, true);
  expect(added.groups.map(({ label }) => label)).toEqual(['y', 'そのほか']);
  expect(must(added.series[0]).values).toEqual([5, 4]);
  expect(must(added.series[0]).rows).toEqual([[1], [2, 0]]);
  // 中央値を足した数字は、どこにも無い数字になる
  const kept = arranged(kinds, cut, false);
  expect(must(kept.series[0]).values).toEqual([5]);
});

test('足せるのは、1 つの項目を数えたか合計したときだけ', () => {
  expect(canAdd(COUNT)).toBe(true);
  expect(canAdd(MEDIAN)).toBe(false);
  expect(canAdd({ ...COUNT, after: 'running' })).toBe(false);
  expect(canAdd({ ...COUNT, more: [{ how: 'count' }] })).toBe(false);
});

test('系列が多いときは 8 つまでにし、合計は変えない', () => {
  const many = answerOf({
    names: ['x'],
    series: Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`s${i}`, [i]])),
  });
  const few = fewSeries(many, true);
  expect(few.series).toHaveLength(8);
  expect(few.series.reduce((total, { values }) => total + (values[0] ?? 0), 0)).toBe(66);
});

test('1 つの数字にできないときは、作らない', () => {
  expect(headline(kinds, true)).toEqual({ value: 9, from: 'sum' });
  expect(headline(kinds, false)).toEqual({ value: null, from: 'many' });
  const days: Answer = { ...kinds, by: { id: 'at', title: '日', type: 'time' } };
  expect(headline(days, false)).toEqual({ value: 3, from: 'last' });
});

test('ならした線と傾き', () => {
  expect(averageOf([1, 3, null, 5], 2)).toEqual([null, 2, 3, 5]);
  expect(trendOf([1, 2, 3, 4])).toBeNull();
  expect(trendOf([1, 2, null, 4, 5, 6])).toEqual([1, 2, 3, 4, 5, 6]);
});

test('並び順や上限を問い合わせで決めていれば、描くときに変えない', () => {
  const names = (query: object): string[] =>
    [...draw('rank', kinds, { ...COUNT, ...query }).matchAll(/>([xyz])</gu)].map(
      ([, name]) => name ?? '',
    );
  expect(names({})).toEqual(['y', 'z', 'x']);
  expect(names({ order: 'small' })).toEqual(['x', 'y', 'z']);
});

test('長さは時間や日で書き、目盛りも切りよくする', () => {
  expect(writerOf({ unit: '分' })(251)).toBe('4時間11分');
  expect(writerOf({ unit: '%' }, 0)(74.6)).toBe('75%');
  expect([90, 300, 6000].map((most) => stepOf('分', [most]))).toEqual([1, 60, 1440]);
  expect(stepOf('本', [6000])).toBe(1);
});

test('保存した設定の、おかしな値は捨てて、残りを使う', () => {
  expect(
    styleFrom({
      goal: '5',
      average: 1.5,
      digits: 2,
      better: 'sideways',
      levels: [
        { from: 9, label: '多い', tone: 'danger' },
        { from: 1, label: ' ', tone: 'success' },
        3,
      ],
      よその設定: 1,
    }),
  ).toEqual({ digits: 2, levels: [{ from: 9, label: '多い', tone: 'danger' }] });
  expect(styleFrom(null)).toEqual({});
  const { levels } = styleFrom({
    levels: [
      { from: 10, label: '遅い', tone: 'danger' },
      { from: 0, label: '良い', tone: 'success' },
    ],
  });
  expect([-1, 0, 10, null].map((value) => levelOf(levels, value)?.label)).toEqual([
    undefined,
    '良い',
    '遅い',
    undefined,
  ]);
});

test('どの見せ方も、描くか、描けない理由を言う', () => {
  LOOKS.filter(({ id }) => id !== 'rows').forEach(({ id }) => {
    expect(draw(id, kinds).length).toBeGreaterThan(50);
  });
  expect(draw('donut', kinds)).toContain('9本');
  const why = draw('donut', kinds, MEDIAN);
  expect(why).toContain('円」では出せない');
  expect(why).not.toContain('9本');
});

test('じょうごは減っていくときだけ、違う単位は 1 つの軸に並べない', () => {
  const whyNot = (id: LookId, answer: Answer): string | null =>
    lookOf(id).whyNot?.(seenOf(answer, COUNT, true, {})) ?? null;
  expect(whyNot('funnel', kinds)).not.toBeNull();
  expect(whyNot('funnel', answerOf({ names: ['a', 'b'], series: { 全体: [5, 2] } }))).toBeNull();
  const [only] = kinds.series;
  const mixed: Answer = { ...kinds, series: [must(only), { ...must(only), unit: '分' }] };
  expect(whyNot('bar', mixed)).toContain('単位');
  expect(whyNot('table', mixed)).toBeNull();
});

test('前の期間は、並べ替えても名前とずれない', () => {
  const [only] = kinds.series;
  const both: Answer = {
    ...kinds,
    series: [must(only), { ...must(only), label: '前', values: [7, 8, 9], before: true }],
  };
  const page = draw('table', both);
  expect(page).toContain('その前の期間');
  expect(page.replaceAll(/<[^>]+>/gu, ' ')).toMatch(/y\s+5本\s+8本/u);
});

test('しきい値は、色だけでなく言葉でも出す', () => {
  const style = { levels: [{ from: 4, label: '多すぎ', tone: 'danger' }] };
  expect(draw('bar', kinds, COUNT, style)).toContain('多すぎ');
  expect(draw('rank', kinds, COUNT, style)).toContain('多すぎ');
});

test('CSV は、式として動く文字を文字のまま残す', () => {
  const csv = csvOf(rawSheet(table, [0, 1, 2], 9));
  expect(csv.startsWith('\uFEFF題名,待ち（分）,マージ\r\n')).toBe(true);
  expect(csv).toContain("'=1+1,20,1970-01-02T09:00:00+09:00");
  expect(csv).toContain('c,,\r\n');
  expect(csvOf({ head: ['a'], rows: [['1,"2"\n3'], [-5]] })).toBe(
    '\uFEFFa\r\n"1,""2""\n3"\r\n-5\r\n',
  );
});

test('何日かおきの数字は、間を詰めて線にする', () => {
  expect(linked([[null, 1, null, 2, null, 3, null]], 7)).toEqual([0, 1, 3, 5, 6]);
  // となりがある点だけなら、空いた所はそのまま見せる
  expect(linked([[1, 2, null, 3, 4]], 5)).toEqual([0, 1, 2, 3, 4]);
  // ほかの系列に数字がある所は、抜かない
  expect(
    linked(
      [
        [1, null, 2],
        [null, 5, null],
      ],
      3,
    ),
  ).toEqual([0, 1, 2]);
  expect(linked([[null, 1, null]], 3)).toEqual([0, 1, 2]);
  expect(linked([], 2)).toEqual([0, 1]);
});

test('ほかの形の書き出しと、ファイルの名前', () => {
  const sheet = sheetOf(kinds, 9, '本数');
  expect(sheet).toEqual({
    head: ['種類', '本数（本）'],
    rows: [
      ['x', 1],
      ['y', 5],
      ['z', 3],
    ],
  });
  expect(JSON.parse(jsonOf('題', sheet))).toEqual({
    title: '題',
    columns: sheet.head,
    rows: sheet.rows,
  });
  expect(tsvOf({ head: ['a'], rows: [['b\tc\nd']] })).toBe('a\nb c d');
  expect(markdownOf({ head: ['a'], rows: [['b|c']] })).toBe('| a |\n| --- |\n| b\\|c |');
  expect(fileName('CI / 時間', 'csv')).toBe('CI_時間.csv');
  expect(fileName('..', 'csv')).toBe('sodatsu.csv');
});

test('文章のパネルは、HTML も危ないリンクも動かさない', () => {
  const page = renderToString(
    h(TextPanel, { text: '# 題\n<img src=x onerror=1>\n[押す](javascript:alert(1))\n- **太い**' }),
  );
  expect(page).toContain('&lt;img');
  expect(page).not.toContain('href');
  expect(page).toContain('<strong>太い</strong>');
  expect(wordsOf('見て https://example.com/a。')).toEqual([
    { type: 'text', text: '見て ' },
    { type: 'link', text: 'https://example.com/a', href: 'https://example.com/a' },
    { type: 'text', text: '。' },
  ]);
  expect(blocksOf('```\n# 中\n```')).toEqual([{ type: 'code', text: '# 中' }]);
});
