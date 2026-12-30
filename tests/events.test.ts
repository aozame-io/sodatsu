import { describe, expect, test } from 'bun:test';

import { build, type Config } from '../src/index.ts';
import { DAY } from '../src/time.ts';
import { afterEvent, eventsFor, eventsIn, wrongIn } from '../src/view/events.ts';
import { termOf, termOfDays } from '../src/view/term.ts';
import { fakeGitHub, NOW } from './fakeGitHub.ts';
import { temp } from './temp.ts';

const now = Date.parse('2026-06-10T00:00:00Z');
const able = (first: string) => ({ first: Date.parse(first), now, tz: 9 });
const event = (day: string) => ({ day, title: 'x' });

describe('出来事の前後', () => {
  test.each([
    // 前も後も長くあれば 4 週間
    ['2026-01-01', '2026-04-01', { start: '2026-04-01', end: '2026-04-28' }],
    // 後が 10 日しか無ければ、1 週間にそろえる
    ['2026-01-01', '2026-06-01', { start: '2026-06-01', end: '2026-06-07' }],
    // 前が 3 日しか無ければ、3 日ずつ
    ['2026-05-29', '2026-06-01', { start: '2026-06-01', end: '2026-06-03' }],
    ['2026-01-01', '2026-06-10', { start: '2026-06-10', end: '2026-06-10' }],
    // 前が無い、まだ来ていない
    ['2026-06-01', '2026-06-01', null],
    ['2026-01-01', '2026-06-11', null],
  ])('データが %s から、%s の出来事', (first, day, days) => {
    expect(afterEvent(event(day), able(first))).toEqual(days);
  });

  test('その前の期間は、出来事の前の日で終わる', () => {
    const days = afterEvent(event('2026-04-01'), able('2026-01-01'));
    const { prev, last } = termOfDays(days ?? { start: '', end: '' }, now, 9);
    expect([prev[1], prev[1] - prev[0]]).toEqual([
      Date.parse('2026-04-01T00:00:00+09:00'),
      28 * DAY,
    ]);
    expect(last[0]).toBe(prev[1]);
  });

  test('出ている期間とその前に起きたものだけを書く', () => {
    const all = ['2026-05-26', '2026-05-27', '2026-06-10', '2026-06-11'].map(event);
    expect(eventsIn(all, termOf(now, 168), 9).map(({ day }) => day)).toEqual([
      '2026-05-27',
      '2026-06-10',
    ]);
  });

  test('リポジトリの出来事は、そのページとまとめにだけ出る。古い順', () => {
    const all = [
      { ...event('2026-06-02'), repo: 'a/b' },
      { ...event('2026-06-03'), repo: 'a/c' },
      event('2026-06-01'),
    ];
    expect(eventsFor(all, 'a/b').map(({ day }) => day)).toEqual(['2026-06-01', '2026-06-02']);
    expect(eventsFor(all, null)).toHaveLength(3);
  });

  test.each([
    [{ day: '2026-02-30', title: 'x' }],
    [{ day: '6/1', title: 'x' }],
    [{ day: '2026-06-01', title: ' ' }],
    [{ day: '2026-06-01', title: 'x', repo: 'a/z' }],
  ])('間違いを、順番で伝える: %j', (wrong) => {
    expect(wrongIn([event('2026-06-01'), wrong], ['a/b'])).toContain('events の 2 番目');
  });
});

test('内側向けの画面にだけ渡す', async () => {
  const run = async (audience: 'internal' | 'public') => {
    const config: Config = {
      audience,
      repos: ['acme/web'],
      plugins: [],
      events: [{ day: '2026-06-01', title: 'ひみつ' }],
    };
    const { api } = fakeGitHub({
      'acme/web': { pulls: [{ title: '直す', opened: 30, merged: 20 }] },
    });
    return build(config, { api, now: NOW, cache: await temp() });
  };
  const { pages } = await run('internal');
  expect(pages[0]?.screen?.events).toHaveLength(1);
  expect(JSON.stringify(await run('public'))).not.toContain('ひみつ');
});
