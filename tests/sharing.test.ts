import { describe, expect, test } from 'bun:test';

import { NONE, takeBoards } from '../src/view/boards.ts';
import {
  hashOf,
  isShared,
  readHash,
  readShared,
  type Shared,
  sharedText,
} from '../src/view/sharing.ts';
import { choices } from './rows.ts';

const BOARD: Shared = {
  name: '朝に見る😀',
  panels: [
    { id: 'wait', width: 2, at: { column: 1, row: 1, width: 6, height: 4 } },
    { id: 'text:note', text: '**2 時間**以内に見る' },
    {
      id: 'data:kinds',
      title: '種類ごと',
      look: 'rank',
      query: { table: 'pulls', measure: { how: 'count' }, by: 'kind' },
    },
  ],
  filters: [{ column: 'kind', is: 'in', value: ['機能'] }],
};

describe('ボードを渡す', () => {
  test('ファイルでもリンクでも、同じボードになる', async () => {
    const whole = { boards: [BOARD], lost: 0 };
    expect(readShared(sharedText([BOARD], 2), choices)).toEqual(whole);
    const hash = `#${await hashOf(BOARD)}`;
    expect(isShared(hash)).toBe(true);
    // チャットなどで切れたり、書きかえられたりしない文字だけにする
    expect(hash).toMatch(/^#board\/shared-[\w-]+$/u);
    expect(await readHash(hash, choices)).toEqual(whole);
  });

  test('このレポートに無いパネルは抜き、数を伝える', () => {
    const more = { ...BOARD, panels: [...BOARD.panels, { id: 'report:gone' as const }] };
    expect(readShared(sharedText([more]), choices)).toEqual({ boards: [BOARD], lost: 1 });
    expect(readShared(sharedText([BOARD]), { ...choices, rows: false }).lost).toBe(1);
  });

  test.each([
    ['{', '読めない'],
    ['[]', 'sodatsu で書き出した'],
    [JSON.stringify({ kind: 'sodatsu-boards', version: 99, boards: [] }), '新しい版'],
    [JSON.stringify({ kind: 'sodatsu-boards', version: 1, boards: [{ name: ' ' }] }), '1 枚も'],
  ])('違うものは、訳を言って止まる: %s', (text, message) => {
    expect(() => readShared(text, choices)).toThrow(message);
  });

  test('途中で切れたリンクと、広げると大きすぎるリンクは読まない', async () => {
    const hash = `#${await hashOf(BOARD)}`;
    await expect(readHash(hash.slice(0, -20), choices)).rejects.toThrow('途中で切れている');
    const huge = await hashOf({ name: 'x'.repeat(2_000_000), panels: [] });
    await expect(readHash(`#${huge}`, choices)).rejects.toThrow('壊れている');
  });

  test('足すと後ろに並び、名前が重なれば番号が付き、1 枚目が開く', () => {
    const { last, own } = takeBoards(NONE, [BOARD, BOARD], [BOARD.name]);
    expect(own.map(({ name }) => name)).toEqual([`${BOARD.name} 2`, `${BOARD.name} 3`]);
    expect(own[0]?.id).toBe(last);
    expect(new Set(own.map(({ id }) => id)).size).toBe(2);
  });
});
