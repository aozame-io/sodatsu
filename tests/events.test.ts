import { describe, expect, test } from 'bun:test';

import { build, type Config } from '../src/index.ts';
import { DAY, HOUR } from '../src/time.ts';
import {
  afterEvent,
  eventsFor,
  eventsIn,
  happenedBy,
  marksAt,
  wrongIn,
} from '../src/view/events.ts';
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

describe('グラフの印', () => {
  const start = (day: string): number => Date.parse(`${day}T00:00:00+09:00`);
  const from = (day: string, hour: number, hours: number, label: string) => ({
    label,
    from: start(day) + hour * HOUR,
    to: start(day) + (hour + hours) * HOUR,
  });
  const marks = (days: string[], ...rest: [Parameters<typeof marksAt>[1], number[]?]) =>
    marksAt(happenedBy(days.map(event), { now, tz: 9 }), ...rest);

  test('1 日ずつなら、その日に付く', () => {
    const days = [from('2026-06-01', 0, 24, '6/1'), from('2026-06-02', 0, 24, '6/2')];
    expect(marks(['2026-06-02'], days)).toEqual([{ at: '6/2', label: '6/2 x' }]);
  });
  test('週や月にまとめたら、その日が入る所に、日付と一緒に付く', () => {
    const weeks = [from('2026-05-25', 0, 168, '5/25'), from('2026-06-01', 0, 168, '6/1')];
    expect(marks(['2026-05-31', '2026-06-04'], weeks)).toEqual([
      { at: '5/25', label: '5/31 x' },
      { at: '6/1', label: '6/4 x' },
    ]);
  });
  test('日の途中で区切る棒では、その日が長く入る方に付く', () => {
    const at = (hour: number) => [
      from('2026-06-01', hour, 24, '6/1'),
      from('2026-06-02', hour, 24, '6/2'),
    ];
    expect(marks(['2026-06-02'], at(9))).toEqual([{ at: '6/2', label: '6/2 x' }]);
    expect(marks(['2026-06-02'], at(17))).toEqual([{ at: '6/1', label: '6/2 x' }]);
  });
  test('1 時間ずつなら、その日の最初に付く', () => {
    const hours = [23, 24, 25].map((hour) => from('2026-06-01', hour, 1, `${hour}`));
    expect(marks(['2026-06-02'], hours)).toEqual([{ at: '24', label: '6/2 x' }]);
  });
  test('数字が無くて抜いた所の出来事は、次に描く所へ送る', () => {
    const days = [1, 2, 3].map((day) => from(`2026-06-0${day}`, 0, 24, `6/${day}`));
    expect(marks(['2026-06-02'], days, [0, 2])).toEqual([{ at: '6/3', label: '6/2 x' }]);
  });
  test('期間の外、まだ来ていない日、時刻でない区切り、同じ名前が 2 つある所には付けない', () => {
    const days = [from('2026-06-10', 0, 24, '6/10'), from('2026-06-11', 0, 24, '6/11')];
    expect(marks(['2026-06-09', '2026-06-11'], days)).toEqual([]);
    expect(marks(['2026-06-10'], [{ label: '月' }])).toEqual([]);
    const twice = [from('2025-06-10', 0, 24, '6/10'), from('2026-06-10', 0, 24, '6/10')];
    expect(marks(['2026-06-10'], twice)).toEqual([]);
  });
  test('まとめでは、どのリポジトリのものかも言う', () => {
    const all = [{ ...event('2026-06-02'), repo: 'a/b' }, event('2026-06-02')];
    expect(happenedBy(all, { now, tz: 9 }, () => 'b').map(({ title }) => title)).toEqual([
      'x（b）',
      'x',
    ]);
  });
});
