import { describe, expect, test } from 'bun:test';

import { countIn } from '../src/client/term.ts';
import { LIMITS } from '../src/findings.ts';
import { lackOf } from '../src/period.ts';
import { DAY, HOUR } from '../src/time.ts';
import { compare } from '../src/view/compare.ts';
import { mergeRows } from '../src/view/merge.ts';
import { metricOf, numbersOf } from '../src/view/metrics.ts';
import { summaryOf } from '../src/view/summary.ts';
import { daysOf, readDays, type Term, termOf, termOfDays } from '../src/view/term.ts';
import { NOW, pull, rowsOf, screen } from './rows.ts';

// NOW は 2026-01-10 12:30（UTC）、日本では 21:30
const TZ = 9;
const at = (text: string): number => Date.parse(`${text}+09:00`);

describe('日で決めた期間', () => {
  test('始めの日の 0 時から、終わりの日が終わるまで。その前は、すぐ前の同じ日数', () => {
    const term = termOfDays({ start: '2026-01-04', end: '2026-01-06' }, NOW, TZ);
    expect(term.last).toEqual([at('2026-01-04T00:00'), at('2026-01-07T00:00')]);
    expect(term.prev).toEqual([at('2026-01-01T00:00'), at('2026-01-04T00:00')]);
    expect([term.name, term.before]).toEqual(['1/4〜1/6', 'その前の3日']);
  });

  test('今日までなら今で切り、その前も同じ時刻で切る', () => {
    const term = termOfDays({ start: '2026-01-09', end: '2026-01-10' }, NOW, TZ);
    expect(term.last).toEqual([at('2026-01-09T00:00'), NOW]);
    expect(term.prev).toEqual([at('2026-01-07T00:00'), NOW - 2 * DAY]);
  });

  test('1 日だけでもよい。年が違えば、年も書く', () => {
    expect(termOfDays({ start: '2025-12-31', end: '2025-12-31' }, NOW, TZ).name).toBe('2025/12/31');
  });

  test.each([1, 3, 14, 15, 17, 30, 31, 90, 365])(
    '%d 日の棒は、すき間も重なりも無く、同じ数ずつ並ぶ',
    (count) => {
      const start = new Date(at('2026-01-10T09:00') - (count - 1) * DAY).toISOString().slice(0, 10);
      const { bars, last, prev } = termOfDays({ start, end: '2026-01-10' }, NOW, TZ);
      const half = bars.length / 2;
      expect(half).toBeLessThanOrEqual(14);
      const joined = (list: Term['bars'], [from, to]: Term['last']): void => {
        expect([list[0]?.[0], list.at(-1)?.[1]]).toEqual([from, to]);
        expect(list.slice(1).map(([begin]) => begin)).toEqual(
          list.slice(0, -1).map(([, end]) => end),
        );
      };
      joined(bars.slice(0, half), prev);
      joined(bars.slice(half), last);
    },
  );

  test('選べるのは、データの始まりからレポートを作った日まで', () => {
    const able = { first: at('2026-01-02T00:00'), now: NOW, tz: TZ };
    const good = { start: '2026-01-02', end: '2026-01-10' };
    expect(readDays(good, able)).toEqual(good);
    const bad = [
      { start: '2026-01-01', end: '2026-01-10' },
      { start: '2026-01-02', end: '2026-01-11' },
      { start: '2026-01-05', end: '2026-01-04' },
      { start: '2026-01-05' },
      { start: '2026-13-05', end: '2026-13-06' },
      { start: '今日', end: '今日' },
      null,
    ];
    expect(bad.map((one) => readDays(one, able))).toEqual(bad.map(() => null));
  });

  test('長さから切り替えると、今日を入れて同じ日数になる。データより前へは出ない', () => {
    const able = { first: at('2026-01-02T00:00'), now: NOW, tz: TZ };
    expect(daysOf(termOf(NOW, 7 * 24), able)).toEqual({ start: '2026-01-04', end: '2026-01-10' });
    expect(daysOf(termOf(NOW, 24), able)).toEqual({ start: '2026-01-10', end: '2026-01-10' });
    expect(daysOf(termOf(NOW, 28 * 24), able).start).toBe('2026-01-02');
  });
});

describe('選んだ期間の数字', () => {
  const web = rowsOf({
    repo: 'acme/web',
    pulls: [pull(1, 30), pull(2, 60)],
    mainRuns: [
      { repo: 'acme/web', start: NOW - 30 * HOUR, minutes: 3, ok: false, once: true, pull: null },
    ],
  });
  const api = rowsOf({
    repo: 'acme/api',
    pulls: [pull(1, 31, { repo: 'acme/api', wait: 90 })],
  });
  const term = termOfDays({ start: '2026-01-08', end: '2026-01-09' }, NOW, 0);

  test('まとめでは、リポジトリごとにも数える。PR に結べない CI の回も落とさない', () => {
    const [one, two] = [screen(web), screen(api)];
    const whole = {
      ...screen(mergeRows([web, api])),
      members: [
        { ...one, repo: 'acme/web', rows: null },
        { ...two, repo: 'acme/api', rows: null },
      ],
    };
    const made = countIn(whole, term);
    expect(made.numbers[term.key]?.merged.last.count).toBe(3);
    expect(made.members.map(({ numbers }) => numbers[term.key])).toEqual([
      numbersOf(web, term),
      numbersOf(api, term),
    ]);
    expect(made.members[0]?.numbers[term.key]?.mainFail.last).toEqual({ value: 100, count: 1 });
  });

  test('1 本ずつの行が無い公開のレポートでは、数え直さない', () => {
    const made = { ...screen(web), rows: null };
    expect(countIn(made, term)).toBe(made);
  });

  test('日で決めた期間では、レポートの気づきも、比べられる長さの案も出さない', () => {
    const made = countIn(screen(web), term);
    expect(summaryOf(made, made.view, term)).toMatchObject({
      pace: 'unknown',
      able: null,
      others: [],
    });
  });
});

describe('その前のデータがそろっていないとき', () => {
  const lack = (hours: number, first: number): string => {
    const { prev, before } = termOf(NOW, hours);
    return lackOf(prev, first, TZ, before);
  };

  test('できて 9 日のリポジトリの 7 日は、比べない。欠けが 1 割までなら比べる', () => {
    expect(lack(168, NOW - 9 * DAY)).toBe(
      'PR は 1/1 からで、その前の7日のデータがそろっていないので、まだ比べられない。',
    );
    expect(lack(168, NOW - 14 * DAY)).toBe('');
    expect(lack(168, NOW - 14 * DAY + 16 * HOUR)).toBe('');
    expect(lack(168, NOW - 14 * DAY + 17 * HOUR)).not.toBe('');
    // 短い期間では、同じ時間の欠けでも大きい
    expect(lack(24, NOW - 2 * DAY + 3 * HOUR)).not.toBe('');
  });

  test('どの数字も変わったと言わず、比べられる短い長さを教える', () => {
    // 4 日ぶんでは、その前が 1 日しか無い。1 日なら、12 本ずつある
    const pulls = Array.from({ length: 60 }, (_, i) =>
      pull(i, i * 2 + 1, { wait: i < 12 ? 300 : 20 }),
    );
    const made = screen(rowsOf({ pulls, first: NOW - 120 * HOUR }));
    const long = termOf(NOW, 96);
    const counted = countIn(made, long);
    const summary = summaryOf(counted, counted.view, long);
    expect(summary).toMatchObject({ pace: 'unknown', able: 24 });
    expect(summary.rest.map(({ finding }) => finding?.tone)).toEqual(
      summary.rest.map(() => 'thin'),
    );
    expect(summary.wait.prev.value).toBeNull();
    expect(compare(counted, metricOf('wait'), termOf(NOW, 24), LIMITS).finding?.tone).toBe('bad');
  });
});

test('並べる長さは、データの全部が入るところまで', () => {
  // tests/rows.ts のデータは 6 日ぶん
  expect(screen(rowsOf({})).choices.windows).toEqual([24, 72, 168]);
});
