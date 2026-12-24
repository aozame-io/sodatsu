import { expect, test } from 'bun:test';

import { type Scored, verdict } from '../examples/pr-risk.ts';
import { readSoroe } from '../examples/soroe.config.ts';

test('soroe のコメントからは、一番高い項目の点を読む', () => {
  const table = '| 点 | 変更 |\n| --- | --- |\n| 🟢 低 **0.08** | 文書 |\n| 🟡 中 **0.39** | 本体 |';
  expect(readSoroe(`<!-- soroe-review-notes -->\n${table}`)).toBe(0.39);
  expect(readSoroe(table)).toBeNull();
  expect(readSoroe('<!-- soroe-review-notes -->\n表の無いコメント')).toBeNull();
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
