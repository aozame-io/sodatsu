/** 画面に渡す行を作る */
import { periodOf } from '../src/period.ts';
import { HOUR } from '../src/time.ts';
import type { PullRow, Rows } from '../src/view/rows.ts';
import { choicesOf, screenOf } from '../src/view/screen.ts';
import { readView } from '../src/view/view.ts';

export const NOW = Date.UTC(2026, 0, 10, 12, 30);
export const pull = (number: number, hoursAgo: number, more: Partial<PullRow> = {}): PullRow => {
  const merged = NOW - hoursAgo * HOUR;
  return {
    id: number,
    repo: 'acme/web',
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
    spent: [],
    fails: 0,
    brokeMain: null,
    firstPass: true,
    ...more,
  };
};
export const rowsOf = (more: Partial<Rows>): Rows => ({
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
  direct: [],
  ...more,
});

export const period = periodOf(NOW, 0, 'hour');
export const choices = choicesOf(period, true, ['output'], NOW - 6 * 24 * HOUR);
export const screen = (rows: Rows) =>
  screenOf(rows, period, readView({}, choices), choices, {}, [], 0);
