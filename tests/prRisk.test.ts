import { expect, test } from 'bun:test';

import { failsOf, type Scored, verdict } from '../examples/pr-risk.ts';
import { readSoroe } from '../examples/soroe.config.ts';

test('soroe のコメントからは、一番高い項目の点を読む', () => {
  const table = '| 点 | 変更 |\n| --- | --- |\n| 🟢 低 **0.08** | 文書 |\n| 🟡 中 **0.39** | 本体 |';
  expect(readSoroe(`<!-- soroe-review-notes -->\n${table}`)).toBe(0.39);
  expect(readSoroe(table)).toBeNull();
  expect(readSoroe('<!-- soroe-review-notes -->\n表の無いコメント')).toBeNull();
});

test('同じコミットが 2 つの PR に入っていたら、CI の回はそのとき開いていた PR に結ぶ', () => {
  const MIN = 60_000;
  const pulls = [
    { number: 1, shas: ['a'], created: 0, merged: 10 * MIN },
    { number: 2, shas: ['a', 'b'], created: 20 * MIN, merged: null },
    { number: 3, shas: ['c'], created: 20 * MIN, merged: null },
  ];
  const run = (sha: string, start: number, conclusion: string) => ({ sha, start: start * MIN, conclusion });
  const fails = failsOf(pulls, [run('a', 1, 'failure'), run('b', 21, 'success'), run('c', 21, 'cancelled')]);
  expect([...fails]).toEqual([[1, 1], [2, 0]]);
});

test('点が当たっているかは、本数が足りるまで言わない', () => {
  const prs = (band: Scored['band'], count: number, broke: number): Scored[] =>
    Array.from({ length: count }, (_, i) => ({
      number: i, title: '', url: '', state: 'merged', merged: 1, score: 0, band, lines: 1, fails: 0, brokeMain: i < broke,
    }));
  const tone = (high: number, low: number, count = 20) =>
    verdict([...prs('高', count, high), ...prs('低', count, low)], 'main').tone;
  expect(tone(5, 1)).toBe('good');
  expect(tone(1, 5)).toBe('bad');
  expect(tone(5, 1, 19)).toBe('thin');
});
