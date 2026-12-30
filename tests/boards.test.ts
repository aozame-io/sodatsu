import { describe, expect, test } from 'bun:test';

import {
  addBoard,
  type Board,
  boardsText,
  changePanel,
  copyPanel,
  freeName,
  keyed,
  NONE,
  putBoard,
  readBoards,
  readPanels,
  removeBoard,
  returnBoard,
  returnPanel,
} from '../src/view/boards.ts';
import { FIRST, readyFor } from '../src/view/ready.ts';
import { screenOf } from '../src/view/screen.ts';
import { keyOf, panelsOf, readView, type View, viewText } from '../src/view/view.ts';
import { choices, period, rowsOf } from './rows.ts';

const board = (id: string, more: Partial<Board> = {}): Board => ({
  id,
  name: id,
  panels: [{ id: 'wait' }],
  ...more,
});
const two = { last: 'b', own: [board('a'), board('b')] };

describe('残したボード', () => {
  test('書いたものを読むと、同じものになる', () => {
    const kept = {
      last: 'a',
      own: [board('a', { panels: [{ id: 'wait', width: 2, height: 3 }, { id: 'report:output' }] })],
    };
    expect(readBoards(JSON.parse(boardsText(kept)), choices)).toEqual(kept);
  });

  test('いまのレポートに無いパネルと、2 つ目の同じパネルだけを抜き、残りは捨てない', () => {
    const panels = [{ id: 'wait' }, { id: 'report:gone' }, { id: 'wait', width: 9 }, 'wait', 3];
    const read = readBoards({ last: 'a', own: [{ id: 'a', name: '自分用', panels }] }, choices);
    expect(read.own).toEqual([{ id: 'a', name: '自分用', panels: [{ id: 'wait' }] }]);
  });

  test('選べなくなった長さは、ページの期間に戻す。パネルは残す', () => {
    const now = { ...choices, windows: [24, 72] };
    expect(
      readPanels(
        [
          { id: 'wait', title: '待ち', hours: 168 },
          { id: 'lead', hours: 72 },
        ],
        now,
      ),
    ).toEqual([
      { id: 'wait', title: '待ち' },
      { id: 'lead', hours: 72 },
    ]);
  });

  test.each([
    [null],
    [[]],
    [{ own: 'x' }],
    [{ last: 'nothing', own: [null, { id: 'a' }, { id: 'a/b', name: 'x', panels: [] }] }],
    [{ last: FIRST, own: [{ id: FIRST, name: 'x', panels: [] }] }],
  ])('読めないものは、無いものとして始める: %j', (input) => {
    expect(readBoards(input, choices)).toEqual(NONE);
  });
});

describe('ボードを変える', () => {
  test('足すと、そのボードが開く。変えるのは、その 1 枚だけ', () => {
    const added = addBoard(NONE, board('a'));
    expect(added.last).toBe('a');
    const changed = putBoard(two, board('a', { name: '速さ' }));
    expect(changed.own.map(({ name }) => name)).toEqual(['速さ', 'b']);
    // 付いてくるボードは、変えたときに初めて残る
    const ready = readBoards(putBoard({ ...NONE, last: 'quality' }, board('quality')), choices);
    expect([ready.last, ready.own.map(({ id }) => id)]).toEqual(['quality', ['quality']]);
  });

  test('消したものを戻すと、元の場所に入る。2 回戻しても増えない', () => {
    const removed = removeBoard(two, 'a');
    expect(removed).toEqual({ last: 'b', own: [board('b')] });
    expect(removeBoard(two, 'b').last).toBe(FIRST);
    const back = returnBoard(removed, board('a'), 0);
    expect(back.own).toEqual(two.own);
    expect(returnBoard(back, board('a'), 0).own).toEqual(two.own);
  });

  test('外したパネルを戻しても、そのあとに足したものは残る', () => {
    const after = [{ id: 'lead' as const }, { id: 'merged' as const }];
    const back = returnPanel(after, { id: 'wait', width: 2 }, 0);
    expect(back.map(({ id }) => id)).toEqual(['wait', 'lead', 'merged']);
    expect(returnPanel(back, { id: 'wait' }, 0)).toEqual(back);
  });

  test('パネルを写すと、すぐ後ろに入り、別々に変えられる', () => {
    const [panels, key] = copyPanel([{ id: 'wait', width: 2 }, { id: 'lead' }], 'wait');
    expect(panels.map(keyOf)).toEqual(['wait', key, 'lead']);
    const changed = changePanel(panels, key, { hours: 72, title: '長めの待ち' });
    expect(changed[0]).toEqual({ id: 'wait', width: 2 });
    expect(changed[1]).toEqual({ id: 'wait', width: 2, hours: 72, title: '長めの待ち', key });
    expect(readPanels(changed, choices)).toEqual(changed);
    // 3 枚目も重ならない
    expect(new Set(copyPanel(changed, key)[0].map(keyOf)).size).toBe(4);
  });

  test('見せ方を変えても同じパネルのままで、あとから足す元の見せ方とも重ならない', () => {
    const chart = changePanel([{ id: 'wait', width: 1 }], 'wait', {
      id: 'wait:chart',
      width: undefined,
    });
    expect(chart).toEqual([{ id: 'wait:chart', key: 'wait' }]);
    const both = [...chart, keyed(chart, { id: 'wait' })];
    expect(readPanels(both, choices)).toEqual(both);
    expect(changePanel(chart, 'wait', { id: 'wait' })).toEqual([{ id: 'wait' }]);
  });

  test('重なる名前には、番号を付ける', () => {
    expect(freeName('速さ', [])).toBe('速さ');
    expect(freeName('速さ', ['速さ', '速さ 2'])).toBe('速さ 3');
  });
});

test.each([
  ['内側向け', choices],
  ['公開向け', { ...choices, rows: false }],
  ['まとめ', { ...choices, many: true }],
])('付いてくるボードは、%s のページで出せるパネルだけになる', (_, able) => {
  const ready = readyFor(able, []);
  expect(ready.length).toBeGreaterThan(0);
  ready.forEach(({ panels }) => {
    const ids = panels.map(({ id }) => id);
    expect(ids.filter((id) => !panelsOf(able).includes(id))).toEqual([]);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

test('表から作るパネルは、その表に行があるときだけ、付いてくるボードに出る', () => {
  const idsOf = (rows: string[][], able = choices): string[] =>
    readyFor(able, [{ id: 'open-pulls', title: '', about: '', columns: [], rows }])
      .flatMap(({ panels }) => panels.map(({ id }) => id))
      .filter((id) => id.startsWith('data:'));
  expect(idsOf([['レビュー']])).toEqual(['data:open-pulls', 'data:open-pulls-age']);
  expect(idsOf([])).toEqual([]);
  expect(idsOf([['レビュー']], { ...choices, rows: false })).toEqual([]);
});

describe('設定に書くパネル', () => {
  test('同じパネルは、key を付ければ、期間を変えて 2 つ置ける。その長さの数字も用意する', () => {
    const panels = [{ id: 'wait' }, { id: 'wait', key: '長め', hours: 100, title: '長めの待ち' }];
    const view = readView({ panels }, choices);
    expect(view.panels).toEqual(panels as View['panels']);
    expect(readView(JSON.parse(viewText(view)), choices)).toEqual(view);
    const made = screenOf(rowsOf({}), period, view, choices, {}, [], 0);
    expect(made.choices.windows).toContain(100);
    expect(made.numbers['100']).toBeDefined();
  });

  test.each([
    [{ title: '' }, 'title は 1 文字から'],
    [{ hours: 0 }, 'wait の hours は'],
    [{ repo: 'acme/web' }, 'まとめのページ'],
  ])('設定の間違いを文で返す: %j', (own, message) => {
    expect(() => readView({ panels: [{ id: 'wait', ...own }] }, choices)).toThrow(message);
  });
});
