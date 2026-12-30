import { describe, expect, test } from 'bun:test';

import {
  addBoard,
  type Board,
  boardsText,
  changeBoard,
  FIRST,
  freeName,
  NONE,
  readBoards,
  removeBoard,
  returnBoard,
  returnPanel,
  templatesFor,
} from '../src/view/boards.ts';
import { panelsOf } from '../src/view/view.ts';
import { choices } from './rows.ts';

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
    const changed = changeBoard(two, 'a', { name: '速さ' });
    expect(changed.own.map(({ name }) => name)).toEqual(['速さ', 'b']);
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

  test('重なる名前には、番号を付ける', () => {
    expect(freeName('速さ', [])).toBe('速さ');
    expect(freeName('速さ', ['速さ', '速さ 2'])).toBe('速さ 3');
  });
});

test.each([
  ['内側向け', choices],
  ['公開向け', { ...choices, rows: false }],
  ['まとめ', { ...choices, many: true }],
])('始まりの形は、%s のページで出せるパネルだけになる', (_, able) => {
  const templates = templatesFor(able);
  expect(templates.length).toBeGreaterThan(0);
  templates.forEach(({ panels }) => {
    const ids = panels.map(({ id }) => id);
    expect(ids.filter((id) => !panelsOf(able).includes(id))).toEqual([]);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
