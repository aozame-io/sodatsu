import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';

import { answer } from '../src/bi/answer.ts';
import { cellsOf, type OwnTable, tableOf } from '../src/data/ownTables.ts';
import { build } from '../src/index.ts';
import { termOf } from '../src/view/term.ts';
import { fakeGitHub, NOW } from './fakeGitHub.ts';
import { temp } from './temp.ts';

const own = (more: Partial<OwnTable> = {}): OwnTable => ({ id: 'costs', file: 'x.csv', ...more });
const at = (text: string): number => Date.parse(text);

describe('CSV を読む', () => {
  test('引用符の中の区切り、改行、重ねた引用符は、文字として読む', () => {
    expect(cellsOf('a,b\r\n"1,2","x\n""y"""\r\n\r\n3,', ',')).toEqual([
      ['a', 'b'],
      ['1,2', 'x\n"y"'],
      ['3', ''],
    ]);
    expect(cellsOf('5" 管,b', ',')).toEqual([['5" 管', 'b']]);
    expect(() => cellsOf('"a', ',')).toThrow('閉じていない');
  });

  test('種類は中身から決める。書いてない時刻のずれは、設定の tz で読む', () => {
    const text =
      '\uFEFFdate,cost,code,ok,url,repo\n2026/12/1,"1,850",012,true,https://a.example,x\n,,,,,\n2026-12-02 09:30,-3.5,7,FALSE,,y';
    const { table, lost } = tableOf(
      text,
      own({ columns: { cost: { title: '費用', unit: '円' } } }),
      9,
    );
    expect(table.columns).toEqual([
      { id: 'date', title: 'date', type: 'time' },
      { id: 'cost', title: '費用', type: 'number', unit: '円' },
      { id: 'code', title: 'code', type: 'text' },
      { id: 'ok', title: 'ok', type: 'flag' },
      { id: 'url', title: 'url', type: 'text' },
      { id: 'repo-in-file', title: 'repo', type: 'text' },
    ]);
    expect([table.id, table.time, table.link, lost]).toEqual(['file:costs', 'date', 'url', 0]);
    expect(table.rows).toEqual([
      [at('2026-12-01T00:00:00+09:00'), 1850, '012', true, 'https://a.example', 'x'],
      [null, null, null, null, null, null],
      [at('2026-12-02T09:30:00+09:00'), -3.5, '7', false, null, 'y'],
    ]);
  });

  test.each([
    ['2026-02-30', null],
    ['2026-12-01T25:00', null],
    ['2026-12-01T10:00Z', at('2026-12-01T10:00:00Z')],
    ['2026-12-01T10:00:30.5-0330', at('2026-12-01T13:30:30Z')],
  ])('時刻 %s', (text, value) => {
    const { table } = tableOf(`d\n${text}`, own({ columns: { d: { type: 'time' } } }), 0);
    expect(table.rows[0]?.[0]).toBe(value);
  });

  test('書いてある種類として読めない値は空にして、数を伝える', () => {
    const { table, lost } = tableOf('n\n1\nなし\n', own({ columns: { n: { type: 'number' } } }), 0);
    expect([table.rows, lost]).toEqual([[[1], [null]], 1]);
  });

  test('JSON の配列と JSON Lines は同じ表になる。入れ子は空にする', () => {
    const rows = [
      { a: 1, b: { c: 1 } },
      { a: 2, d: 'x' },
    ];
    const lines = rows.map((row) => JSON.stringify(row)).join('\n');
    const { table } = tableOf(lines, own(), 0);
    expect(table).toEqual(tableOf(JSON.stringify(rows), own(), 0).table);
    expect(table.rows).toEqual([
      [1, null, null],
      [2, null, 'x'],
    ]);
  });

  test('時刻の列が 2 つなら、書くまで期間で絞らない', () => {
    const text = 'a,b\n2026-12-01,2026-12-02';
    expect(tableOf(text, own(), 0).table.time).toBeUndefined();
    expect(tableOf(text, own({ time: 'b' }), 0).table.time).toBe('b');
    expect(tableOf('a\n2026-12-01', own({ time: null }), 0).table.time).toBeUndefined();
  });

  test.each([
    ['a,a\n1,2', {}, '同じ見出し'],
    ['a,\n1,2', {}, '2 列目の見出しが空'],
    ['a\n1,2', {}, '1 行目の列が'],
    ['', {}, '列が 1 つも'],
    ['{"a"', {}, 'JSON'],
    ['a\n1', { time: 'b' }, 'ファイルに無い'],
    ['a\n1', { columns: { b: {} } }, 'ファイルに無い'],
    ['a\nx', { time: 'a', columns: { a: { type: 'text' as const } } }, '時刻ではない'],
  ])('間違いは文で返す: %j %j', (text, more, message) => {
    expect(() => tableOf(text, own(more), 0)).toThrow(message);
  });
});

describe('レポートに入れる', () => {
  const run = async (tables: OwnTable[], audience: 'internal' | 'public' = 'internal') =>
    build(
      { audience, repos: [{ repo: 'acme/web', tables }], plugins: [] },
      { api: fakeGitHub({ 'acme/web': {} }).api, now: NOW, cache: await temp() },
    );

  test('ボードの問い合わせで数えられる', async () => {
    const file = join(await temp(), 'costs.csv');
    await Bun.write(file, 'date,cost\n2026-06-09,100\n2026-06-08,50\n2026-05-01,7');
    const { pages } = await run([own({ file })]);
    const query = { table: 'file:costs', measure: { how: 'sum' as const, column: 'cost' } };
    const got = answer(pages[0]?.screen?.tables ?? [], query, { term: termOf(NOW, 168), tz: 0 });
    expect(got.series[0]?.values).toEqual([150]);
  });

  test('公開のレポートでは、ファイルを読みもしない', async () => {
    const { pages } = await run([own({ file: '/nothing' })], 'public');
    expect(pages[0]?.tables).toEqual([]);
  });

  test.each([
    [[own({ file: '/nothing' })], 'repos の 1 番目 の tables の 1 番目のファイルを開けない'],
    [[own({ id: 'a b' })], 'id は、英数字'],
  ])('開けないファイルと、使えない id は、読み込みの前に止まる', async (tables, message) => {
    await expect(run(tables)).rejects.toThrow(message);
  });
});
