import { describe, expect, test } from 'bun:test';

import { answer } from '../src/bi/answer.ts';
import { readQuery } from '../src/bi/readQuery.ts';
import { cut, joined, type Table, tableAbout } from '../src/bi/table.ts';
import { HOUR } from '../src/time.ts';
import { boardsText, readBoards } from '../src/view/boards.ts';
import { termOf } from '../src/view/term.ts';
import { readPanel, readView, viewText } from '../src/view/view.ts';
import { choices } from './rows.ts';

const NOW = Date.parse('2026-12-20T00:00:00Z');
const term = termOf(NOW, 168);
const at = (hours: number): number => NOW - hours * HOUR;
/** 4 行目だけが、直近 7 日より前 */
const runs: Table = {
  id: 'runs',
  title: '実行',
  about: '1 回が 1 行。',
  time: 'at',
  columns: [
    { id: 'at', title: '時刻', type: 'time' },
    { id: 'name', title: '名前', type: 'text' },
    { id: 'took', title: '時間', type: 'number', unit: '分' },
    { id: 'ok', title: '通った', type: 'flag' },
  ],
  rows: [
    [at(1), 'lint', 2, true],
    [at(2), 'test', 10, false],
    [at(30), 'test', 6, true],
    [at(200), 'test', 100, false],
  ],
};
const ask = (query: object, more: object = {}) =>
  answer([runs], readQuery({ table: 'runs', ...query }), { term, tz: 9, ...more });

describe('問い合わせの答え', () => {
  test('分けなければ数字 1 つ。期間の外は数えない', () => {
    expect(ask({}).series).toMatchObject([{ label: '件数', values: [3], rows: [[0, 1, 2]] }]);
    const middle = ask({ measure: { how: 'median', column: 'took' } });
    expect([middle.unit, middle.series[0]?.values]).toEqual(['分', [6]]);
    expect(ask({ measure: { how: 'share', column: 'ok' } }).series[0]?.values).toEqual([66.7]);
  });

  test('列ごとに分けると、大きい順。split で系列が分かれる', () => {
    const got = ask({ by: 'name', split: 'ok' });
    expect(got.groups.map(({ label }) => label)).toEqual(['test', 'lint']);
    expect(got.series.map(({ label, values }) => [label, values])).toEqual([
      ['はい', [1, 1]],
      ['いいえ', [1, 0]],
    ]);
  });

  test('時刻で分けると、ページの棒と同じ区切りになり、足すと全部になる。その前の期間も同じ', () => {
    const got = ask({ by: 'at' });
    expect(got.groups).toHaveLength(7);
    expect(got.series[0]?.values.at(-1)).toBe(2);
    const before = ask({ by: 'at' }, { term: { ...term, last: term.prev } });
    expect(before.groups).toHaveLength(7);
    expect(before.series[0]?.rows.flat()).toEqual([3]);
  });

  test('条件で絞る。ボード全体の条件は、その列が無い表には効かない', () => {
    const over = { filters: [{ column: 'took', is: 'over', value: 6 }] };
    expect(ask(over).series[0]?.rows).toEqual([[1, 2]]);
    const shared = [
      { column: 'name', is: 'has', value: 'LIN' },
      { column: 'gone', is: 'eq', value: 1 },
    ];
    expect(ask({}, { filters: shared }).series[0]?.rows).toEqual([[0]]);
  });

  test('無い表と無い列は、名前を言って止まる', () => {
    expect(() => ask({ table: 'gone' })).toThrow('「gone」という表');
    expect(() => ask({ by: 'gone' })).toThrow('「実行」に「gone」という列は無い');
  });
});

describe('表', () => {
  test('まとめでは、repo の列を先頭に足してつなぎ、リポジトリで絞れる', () => {
    const [all] = joined(['a/x', 'a/y'].map((repo) => ({ repo, tables: [runs] })));
    expect(all?.columns[0]?.id).toBe('repo');
    expect(all?.rows).toHaveLength(8);
    const got = answer(all === undefined ? [] : [all], readQuery({ table: 'runs' }), {
      term,
      tz: 9,
      repo: 'a/y',
    });
    expect(got.series[0]?.rows).toEqual([[4, 5, 6]]);
  });

  /** 1 時間に 10 行ずつ、新しい順 */
  const hourly = (count: number): Table => ({
    ...runs,
    rows: Array.from({ length: count }, (_, i) => [at(i / 10), 'x', 1, true]),
  });

  test('多すぎる行は新しい方から残し、入れなかった行が期間に入るときだけ、そう言う', () => {
    const table = cut(hourly(9000));
    expect(table.rows).toHaveLength(5000);
    expect(table.rows[0]?.[0]).toBe(at(0));
    expect(tableAbout(table)).toContain('9,000 行のうち 5,000 行');
    const notes = (hours: number, query: object = {}): string[] =>
      answer([table], readQuery({ table: 'runs', ...query }), { term: termOf(NOW, hours), tz: 9 })
        .notes;
    // 5,000 行で 500 時間。7 日は全部あり、28 日は途中から無い
    expect(notes(168)).toEqual([]);
    expect(notes(672).join('')).toContain('少なく数えている');
    // その前の 14 日は、途中から無い
    expect(notes(336, { compare: true }).join('')).toContain('比べていない');
  });

  test('つないだ表も、いちばん早く切れたリポジトリより前は、そろっていないと言う', () => {
    const [all] = joined([
      { repo: 'a/x', tables: [cut(hourly(9000))] },
      { repo: 'a/y', tables: [{ ...runs, rows: [[at(1), 'y', 1, true]] }] },
    ]);
    expect(all?.rows).toHaveLength(5000);
    expect(all?.lack?.all).toBe(9001);
    const { notes } = answer(all === undefined ? [] : [all], readQuery({ table: 'runs' }), {
      term: termOf(NOW, 672),
      tz: 9,
    });
    expect(notes).toHaveLength(1);
  });

  test('時刻の無い表は、つないで多すぎても、後ろのリポジトリが消えない', () => {
    const { time: _, ...still } = hourly(4000);
    const [all] = joined(['a/x', 'a/y'].map((repo) => ({ repo, tables: [still] })));
    const counts = Map.groupBy(all?.rows ?? [], ([repo]) => repo);
    expect([...counts.values()].map(({ length }) => length)).toEqual([2500, 2500]);
  });
});

describe('残す形', () => {
  const inside = { ...choices, rows: true };
  const panel = {
    id: 'data:x',
    title: '数',
    query: { table: 'runs', measure: { how: 'count' } },
    look: 'line',
    style: { goal: 3 },
  };
  const note = { id: 'text:memo', text: 'ここを見る' };
  const filters = [{ column: 'name', is: 'eq', value: 'lint' }];

  test('設定ファイルにもボードにも、そのまま残る', () => {
    const view = readView({ panels: [panel, note], filters }, inside);
    expect(readView(JSON.parse(viewText(view)), inside)).toEqual(view);
    expect(view).toMatchObject({ panels: [panel, note], filters });
    const { own } = readBoards(
      { own: [{ id: 'a', name: 'a', panels: [panel, note], filters }] },
      inside,
    );
    expect(own[0]).toMatchObject({ panels: [panel, note], filters });
    expect(readBoards(JSON.parse(boardsText({ last: 'a', own })), inside).own).toEqual(own);
  });

  test('間違いは文で止める。公開のレポートでは、文章だけが置ける', () => {
    const read =
      (one: object, on = inside) =>
      () =>
        readPanel(one, on);
    expect(read({ ...panel, title: undefined })).toThrow('title が要る');
    expect(read({ ...panel, look: 'pie3d' })).toThrow('look「pie3d」は無い');
    expect(read({ ...panel, query: { table: 'x', measure: { how: 'sum' } } })).toThrow('column');
    expect(read({ id: 'wait', query: panel.query })).toThrow('query は書けない');
    const outside = { ...choices, rows: false };
    expect(read(panel, outside)).toThrow('公開のレポートでは出せない');
    expect(readPanel(note, outside)).toMatchObject(note);
  });
});
