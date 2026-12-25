import { expect, test } from 'bun:test';

import { ciOf, holdOf, inOrder, type Open, type Scored, verdict } from '../examples/pr-risk.ts';
import { readSoroe } from '../examples/soroe.config.ts';

test('soroe のコメントからは、一番高い項目の点と、見てほしいことを読む', () => {
  const table = [
    '| 点 | 変更 | 行 | 見てほしいこと |',
    '| --- | --- | ---: | --- |',
    '| 🟢 低 **0.08** | 文書 | 3 |  |',
    '| 🟡 中 **0.39** | 本体 | 20 | `a \\| b` が変わらないか |',
    '| 🟡 中 **0.39** | ほか | 20 | 後の方 |',
  ].join('\n');
  expect(readSoroe(`<!-- soroe-review-notes -->\n${table}`)).toEqual({
    score: 0.39,
    look: 'a | b が変わらないか',
  });
  expect(readSoroe(table)).toBeNull();
  expect(readSoroe('<!-- soroe-review-notes -->\n表の無いコメント')).toBeNull();
});

const run = (conclusion: string) => ({ conclusion });
test('CI は、1 つでも落ちていれば落ちた、終わっていなければ動いている', () => {
  expect(ciOf([run('success'), run('in_progress'), run('failure')])).toBe('落ちた');
  expect(ciOf([run('success'), run('in_progress')])).toBe('動いている');
  expect(ciOf([run('cancelled'), run('success')])).toBe('通った');
  expect(ciOf([run('cancelled')])).toBe('結果なし');
  expect(ciOf([])).toBe('結果なし');
});

test('次に見るのは、点の高い順。同じ点なら先に開いた方で、点の無いものは最後', () => {
  const open = (number: number, score: number | null, created: number): Open => ({
    number,
    title: '',
    url: '',
    draft: false,
    created,
    lines: 1,
    ci: '通った',
    score,
    look: '',
    stale: false,
  });
  const order = inOrder([
    open(1, null, 0),
    open(2, 0.39, 5),
    open(3, 0.39, 4),
    open(4, 0.55, 9),
    open(5, 0, 1),
  ]);
  expect(order.map((pr) => pr.number)).toEqual([4, 3, 2, 5, 1]);
});

test('下書き、CI が通っていないもの、点の無いものは、いま見るものに入れない', () => {
  const ready = { draft: false, ci: '通った', score: 0 } as const;
  expect(holdOf(ready)).toBeNull();
  expect(holdOf({ ...ready, ci: '結果なし' })).toBeNull();
  expect(holdOf({ ...ready, draft: true })).toBe('下書き');
  expect(holdOf({ ...ready, ci: '落ちた' })).toBe('CI が落ちている');
  expect(holdOf({ ...ready, ci: '動いている' })).toBe('CI が動いている');
  expect(holdOf({ ...ready, score: null })).toBe('点が無い');
});

test('点が当たっているかは、本数が足りるまで言わない', () => {
  const prs = (band: Scored['band'], count: number, broke: number): Scored[] =>
    Array.from({ length: count }, (_, i) => ({
      number: i,
      title: '',
      url: '',
      state: 'merged',
      merged: 1,
      score: 0,
      band,
      lines: 1,
      fails: 0,
      brokeMain: i < broke,
    }));
  const tone = (high: number, low: number, count = 20) =>
    verdict([...prs('高', count, high), ...prs('低', count, low)], 'main').tone;
  expect(tone(5, 1)).toBe('good');
  expect(tone(1, 5)).toBe('bad');
  expect(tone(5, 1, 19)).toBe('thin');
});
