import { describe, expect, test } from 'bun:test';

import { dataOf, panelsFrom, placesOf, TEXT } from '../src/client/places.ts';
import { readBoards, readPanels } from '../src/view/boards.ts';
import { spotsOf } from '../src/view/placing.ts';
import type { PanelPlace } from '../src/view/view.ts';
import { choices } from './rows.ts';

const query = { table: 'pulls', measure: { how: 'count' } } as const;
const old: PanelPlace[] = [
  { id: 'wait' },
  { id: 'merged', title: '入れた PR', hours: 72 },
  { id: 'wait:chart', width: 2 },
  { id: 'report:output', width: 4, height: 2 },
  { id: 'data:a', title: '件数', width: 2, look: 'bar', query, style: { goal: 3 } },
  { id: 'text:note', text: '約束', key: 'note' },
];

describe('前に残したボードを、新しい並べ方で読む', () => {
  test('幅 1〜4 は、12 列のうちの 3〜12 列になり、入らなければ次の段に行く', () => {
    expect([...spotsOf(old).values()].map(({ column, width }) => [column, width])).toEqual([
      [1, 3],
      [4, 3],
      [7, 6],
      [1, 12],
      [1, 6],
      [7, 3],
    ]);
    const rows = [...spotsOf(old).values()].map(({ row }) => row);
    expect(rows).toEqual([1, 1, 1, 9, 25, 25]);
  });

  test('動かすまでは保存した形のままで、動かすと場所だけが足され、ほかの設定は残る', () => {
    const input = { last: 'a', own: [{ id: 'a', name: '自分用', panels: old }] };
    expect(readBoards({ version: 1, ...input }, choices)).toEqual(input);
    const moved = panelsFrom(placesOf(old), old, {}, choices);
    expect(moved.map(({ at: _at, ...rest }) => rest)).toEqual(
      old.map(({ width: _w, height: _h, ...rest }) => rest),
    );
    // もう 1 度読んでも、描いても、同じ場所のまま
    expect(readPanels(moved, choices)).toEqual(moved);
    expect(spotsOf(moved)).toEqual(spotsOf(old));
  });

  test('場所の決まったものに、決まっていないものが混ざると、その下に置く', () => {
    const at = { column: 5, row: 3, width: 6, height: 4 };
    const spots = spotsOf([{ id: 'lead' }, { id: 'wait', at }]);
    expect(spots.get('wait')).toEqual(at);
    expect(spots.get('lead')?.row).toBe(7);
  });
});

describe('画面で変えたものをパネルに戻す', () => {
  const widgets = {
    'data:pulls': { title: 'PRの数', data: dataOf({ id: 'data:pulls', look: 'number', query }) },
    [TEXT]: { title: '文章', data: { id: TEXT, text: 'ここに書く' } },
  };
  const spot = { column: 1, row: 1, width: 3, height: 8 };

  test('一覧から足すと、初めの問い合わせと題名を持つ。2 つ目には key が付く', () => {
    const added = panelsFrom(
      [
        { id: 'data:pulls', widget: 'data:pulls', ...spot },
        { id: 'data:pulls-2', widget: 'data:pulls', ...spot },
        { id: TEXT, widget: TEXT, ...spot },
      ],
      [],
      widgets,
      choices,
    );
    expect(added).toEqual([
      { id: 'data:pulls', title: 'PRの数', look: 'number', query, at: spot },
      { id: 'data:pulls', title: 'PRの数', look: 'number', query, at: spot, key: 'data:pulls-2' },
      { id: TEXT, text: 'ここに書く', at: spot },
    ]);
  });

  test('長すぎる題名は切り、読めない中身になっても、置いてあったパネルは消さない', () => {
    const before: PanelPlace[] = [{ id: 'wait', at: spot }];
    const [long] = panelsFrom(
      [{ id: 'wait', widget: 'wait', title: 'あ'.repeat(80), data: { id: 'wait' }, ...spot }],
      before,
      widgets,
      choices,
    );
    expect(long?.title).toHaveLength(60);
    const broken = [{ id: 'wait', widget: 'wait', data: { id: 'gone' }, ...spot, column: 4 }];
    expect(panelsFrom(broken, before, widgets, choices)).toEqual([
      { id: 'wait', at: { ...spot, column: 4 } },
    ]);
  });

  test('数字 1 つの幅のままグラフに変えると、半分の幅に広がる', () => {
    const [chart] = panelsFrom(
      [{ id: 'wait', widget: 'wait', data: { id: 'wait:chart' }, ...spot }],
      [{ id: 'wait', at: spot }],
      widgets,
      choices,
    );
    expect(chart).toEqual({ id: 'wait:chart', key: 'wait', at: { ...spot, width: 6 } });
  });
});

test.each([[{ column: 0, row: 1, width: 3, height: 3 }], [{ column: 1 }], ['x']])(
  '読めない場所のパネルは抜く: %j',
  (at) => {
    expect(readPanels([{ id: 'wait', at }, { id: 'lead' }], choices)).toEqual([{ id: 'lead' }]);
  },
);
