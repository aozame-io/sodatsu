import { describe, expect, test } from 'bun:test';

import { barsOf, compare, compareAll, metricOf } from '../examples/views/metrics.ts';
import type { PullRow, Rows } from '../examples/views/rows.ts';
import { hoursOf } from '../examples/views/timeline.tsx';
import { readView } from '../examples/views/view.ts';
import { LIMITS } from '../src/findings.ts';
import { HOUR } from '../src/time.ts';

const NOW = Date.UTC(2026, 0, 10, 12, 30);
const pull = (number: number, hoursAgo: number, more: Partial<PullRow> = {}): PullRow => {
  const merged = NOW - hoursAgo * HOUR;
  return {
    number,
    title: `PR ${number}`,
    viewpoint: '機能',
    weight: '小',
    lines: 100,
    files: 1,
    firstCommit: null,
    created: merged - HOUR,
    merged,
    released: null,
    wait: 60,
    fails: 0,
    brokeMain: null,
    firstPass: true,
    ...more,
  };
};
const rowsOf = (more: Partial<Rows>): Rows => ({
  repo: 'acme/web',
  branch: 'main',
  now: NOW,
  tz: 0,
  first: NOW - 48 * HOUR,
  pulls: [],
  pullRuns: [],
  mainRuns: [],
  red: [],
  releases: [],
  ...more,
});

describe('画面の中で数える', () => {
  // 直近は 12 本で待ち 90 分、その前は 12 本で 60 分
  const rows = rowsOf({
    pulls: Array.from({ length: 24 }, (_, i) =>
      i < 12 ? pull(i + 1, i + 0.5, { wait: 90 }) : pull(i + 1, i + 12.5),
    ),
  });

  test('しきい値を変えると、同じ数字でも「変わった」になったりならなかったりする', () => {
    expect(compare(rows, metricOf('wait'), 24, LIMITS).finding?.tone).toBe('bad');
    expect(compare(rows, metricOf('wait'), 24, { ...LIMITS, ratio: 1.6 }).finding).toBeNull();
    expect(compare(rows, metricOf('wait'), 24, { ...LIMITS, count: 13 }).finding?.tone).toBe('thin');
  });

  test('悪くなったものを先に並べる', () => {
    expect(compareAll(rows, 24, LIMITS)[0]?.metric.id).toBe('wait');
  });

  test('棒の本数を足すと、直近とその前の数になる', () => {
    const { last, prev } = compare(rows, metricOf('merged'), 24, LIMITS);
    const bars = barsOf(rows, metricOf('merged'), 24);
    const count = (recent: boolean): number =>
      bars.filter((b) => b.recent === recent).reduce((s, b) => s + b.count, 0);
    expect([count(false), count(true)]).toEqual([prev.count, last.count]);
  });
});

test('時間の行: 赤い区間は時間の境目で切り、今より先には延ばさない', () => {
  const from = Date.UTC(2026, 0, 10, 10, 40);
  const hours = hoursOf(rowsOf({ first: from, red: [{ from, to: null }], pulls: [pull(1, 1)] }));
  expect(hours.map((h) => h.red.map((r) => (r.to - r.from) / 60_000))).toEqual([[30], [60], [20]]);
  expect(hours.map((h) => h.pulls.length)).toEqual([0, 1, 0]);
});

describe('設定ファイル', () => {
  test('省いたものは既定になる。パネルは名前だけでもよい', () => {
    expect(readView({ panels: ['wait'] })).toEqual({
      hours: 24,
      limits: LIMITS,
      goals: {},
      panels: [{ id: 'wait' }],
    });
  });

  test.each([
    [{ hours: 5 }, 'hours は'],
    [{ panels: ['speed'] }, '「speed」というパネルは無い'],
    [{ panels: ['wait', 'wait'] }, '「wait」が 2 つある'],
    [{ goals: { speed: 1 } }, '「speed」という数字は無い'],
    [{ limits: { ratio: 0 } }, 'ratio は'],
    [{ window: 24 }, '「window」という設定は無い'],
    [[], '{ } で囲んだ'],
  ])('間違いを文で返す: %j', (input, message) => {
    expect(() => readView(input)).toThrow(message);
  });
});
