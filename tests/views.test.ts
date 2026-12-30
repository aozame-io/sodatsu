import { describe, expect, test } from 'bun:test';

import { redIn, redMinutes, rowsDuring, unitOf } from '../src/client/hours.ts';
import { LIMITS } from '../src/findings.ts';
import { GROUPS, standard } from '../src/index.ts';
import type { Span } from '../src/period.ts';
import { HOUR } from '../src/time.ts';
import { amountText } from '../src/units.ts';
import { compare, compareAll } from '../src/view/compare.ts';
import { long, metricOf, METRICS, put } from '../src/view/metrics.ts';
import type { PullRow } from '../src/view/rows.ts';
import { screenOf } from '../src/view/screen.ts';
import { spentIn, tailIn, whereOf } from '../src/view/spent.ts';
import { summaryOf } from '../src/view/summary.ts';
import { termOf } from '../src/view/term.ts';
import { readView, type View, viewText } from '../src/view/view.ts';
import { screen, rowsOf, pull, NOW, choices, period } from './rows.ts';

const DAY_1 = termOf(NOW, 24);

describe('画面の数字', () => {
  // 直近は 12 本で待ち 90 分、その前は 12 本で 60 分
  const rows = screen(
    rowsOf({
      pulls: Array.from({ length: 24 }, (_, i) =>
        i < 12 ? pull(i + 1, i + 0.5, { wait: 90 }) : pull(i + 1, i + 24.5),
      ),
    }),
  );

  test('しきい値を変えると、同じ数字でも「変わった」になったりならなかったりする', () => {
    expect(compare(rows, metricOf('wait'), DAY_1, LIMITS).finding?.tone).toBe('bad');
    expect(compare(rows, metricOf('wait'), DAY_1, { ...LIMITS, ratio: 1.6 }).finding).toBeNull();
    expect(compare(rows, metricOf('wait'), DAY_1, { ...LIMITS, count: 13 }).finding?.tone).toBe(
      'thin',
    );
  });

  test('悪くなったものを先に並べる', () => {
    expect(compareAll(rows, DAY_1, LIMITS)[0]?.metric.id).toBe('wait');
  });

  test('棒の本数を足すと、直近とその前の数になる', () => {
    const { last, prev } = compare(rows, metricOf('merged'), DAY_1, LIMITS);
    const bars = rows.numbers['24']?.merged.bars ?? [];
    const count = (from: number): number =>
      bars.slice(from, from + bars.length / 2).reduce((s, b) => s + b.count, 0);
    expect([count(0), count(bars.length / 2)]).toEqual([prev.count, last.count]);
  });
});

test.each([
  [0, '0分'],
  [7.5, '7.5分'],
  [59.4, '59分'],
  [59.6, '1時間'],
  [60, '1時間'],
  [251.3, '4時間11分'],
  [47 * 60 + 40, '2日'],
  [54.1 * 60, '2日6時間'],
])('長さは、分から日まで読みやすい単位で書く: %d分', (minutes, text) => {
  expect(long(minutes)).toBe(text);
});
test('単位が時間でない数字と、レポートの「時間」は、そのままにする', () => {
  expect(put(metricOf('lead'), 54.1)).toBe('2日6時間');
  expect(put(metricOf('firstPass'), 56.5)).toBe('56.5%');
  expect(put(metricOf('wait'), null)).toBe('—');
  expect([amountText(251.3, '分'), amountText(54.1, '時間'), amountText(1200)]).toEqual([
    '4時間11分',
    '54.1時間',
    '1,200',
  ]);
});

test('CI が落ちていた区間は行の境目で切り、いまも落ちているものは、今より先には延ばさない', () => {
  const from = NOW - 110 * 60_000;
  const rows = rowsOf({ red: [{ repo: 'acme/web', from, to: null }] });
  const slots = [0, 1, 2, 3].map((i) => NOW - 140 * 60_000 + i * HOUR);
  const red = slots.map((at) => redMinutes(redIn(rows, at, at + HOUR)));
  expect(red).toEqual([30, 60, 20, 0]);
});

test.each([
  [1, 'hour'],
  [3, 'day'],
  [28, 'day'],
  [90, 'week'],
] as const)('PR を時間の順に並べる行は、%d日なら %s ごと', (days, unit) => {
  expect(unitOf([NOW - days * 24 * HOUR, NOW])).toBe(unit);
});
test('PR のページは、選んだ期間に入ったものだけにする。その前と同じ PR は出ない', () => {
  const rows = rowsOf({
    pulls: [pull(1, 0), pull(2, 23), pull(3, 24), pull(4, 30)],
    releases: [1, 30].map((ago) => ({ repo: 'acme/web', at: NOW - ago * HOUR })),
  });
  const numbers = (span: Span) => rowsDuring(rows, span).pulls.map(({ number }) => number);
  expect(numbers(DAY_1.last)).toEqual([1, 2]);
  expect(numbers(DAY_1.prev)).toEqual([3, 4]);
  expect(rowsDuring(rows, DAY_1.last).releases).toHaveLength(1);
});

describe('設定の view', () => {
  test('省いたものは既定になる。パネルは名前だけでもよい', () => {
    expect(readView({ panels: ['wait', 'report:output'] }, choices)).toEqual({
      pages: ['digest', 'timeline', 'explore', 'report', 'board'],
      hours: 24,
      limits: LIMITS,
      goals: {},
      panels: [{ id: 'wait' }, { id: 'report:output' }],
    });
  });

  test('付いてくる指標は、どれもアイコンと、決まった分類を持つ', () => {
    const lost = standard({ with: 'all' }).filter(
      ({ icon, group }) =>
        icon === undefined || !(GROUPS as readonly (string | undefined)[]).includes(group),
    );
    expect(lost.map(({ name }) => name)).toEqual([]);
  });

  test('画面から写した文を貼ると、同じ形になる', () => {
    const view = readView(
      { hours: 12, goals: { wait: 30 }, pages: ['board'], panels: [] },
      choices,
    );
    expect(readView(JSON.parse(viewText(view)), choices)).toEqual(view);
  });

  test.each([
    [{ hours: 0 }, 'hours は'],
    [{ panels: ['speed'] }, '「speed」は無い'],
    [{ panels: ['report:nothing'] }, '「report:nothing」は無い'],
    [{ panels: ['wait', 'wait'] }, '「wait」が 2 つある'],
    [{ panels: [{ id: 'wait', width: 5 }] }, 'width は 1 から 4'],
    [{ pages: [] }, 'pages が空'],
    [{ goals: { speed: 1 } }, '「speed」という設定は無い'],
    [{ limits: { ratio: 0 } }, 'ratio は'],
    [{ window: 24 }, '「window」という設定は無い'],
    [[], '{ } で囲む'],
  ])('間違いを文で返す: %j', (input, message) => {
    expect(() => readView(input, choices)).toThrow(message);
  });

  test('画面では、数字の用意がある長さだけを選べる', () => {
    const { choices: made } = screen(rowsOf({}));
    expect(readView({ hours: 72 }, made).hours).toBe(72);
    expect(() => readView({ hours: 12 }, made)).toThrow('24、72、168 のどれか');
  });
});

describe('概要', () => {
  /** 直近とその前に、それぞれ 12 本。どちらも 24 時間の中に入る */
  const halves = (last: Partial<PullRow>, prev: Partial<PullRow>, each = 12): PullRow[] =>
    Array.from({ length: each * 2 }, (_, i) =>
      i < each ? pull(i, 1 + i, last) : pull(i, 25 + i - each, prev),
    );
  const from = (pulls: PullRow[], own: Partial<View> = {}) => {
    const made = screenOf(
      rowsOf({ pulls }),
      period,
      readView({}, choices),
      choices,
      {
        24: [
          { tone: 'neutral', text: '自作の気づき。', plugin: 'mine' },
          { tone: 'bad', text: '待ちの気づき。', plugin: 'stalls' },
        ],
        72: [{ tone: 'bad', text: '3 日の気づき。', plugin: 'stalls' }],
      },
      [],
      0,
    );
    const view = { ...made.view, ...own };
    return { made, summary: summaryOf(made, view, termOf(NOW, view.hours)) };
  };

  test.each([
    ['slower', 300, 20],
    ['faster', 20, 300],
    ['same', 60, 60],
  ] as const)('マージまでの時間の動きで、%s を決める', (pace, last, prev) => {
    expect(from(halves({ wait: last }, { wait: prev })).summary.pace).toBe(pace);
  });

  test('速さは、行数や本数やリードタイムが動いても変わらない', () => {
    const lead = (hours: number) => ({
      firstCommit: NOW - 100 * HOUR,
      released: NOW - 100 * HOUR + hours * HOUR,
    });
    const { summary } = from(
      halves({ wait: 60, lines: 900, ...lead(90) }, { wait: 60, lines: 100, ...lead(5) }),
    );
    expect(summary.rest.find(({ metric }) => metric.id === 'lead')?.finding?.tone).toBe('bad');
    expect(summary.pace).toBe('same');
  });

  test('数が足りなければ速いとも遅いとも言わず、比べられる長さがあれば教える', () => {
    // 24 時間では 6 本ずつ、36 時間でも、その前と合わせて足りない
    expect(from(halves({ wait: 300 }, { wait: 20 }, 6)).summary).toMatchObject({
      pace: 'unknown',
      able: null,
    });
    expect(from([]).summary.pace).toBe('unknown');
    // 12 時間では足りず、24 時間なら 12 本ずつある
    const spread = Array.from({ length: 24 }, (_, i) => pull(i, i * 2 + 0.5));
    expect(from(spread, { hours: 12 }).summary).toMatchObject({ pace: 'unknown', able: 24 });
  });

  test('ほかの数字は、マージまでの時間のほか全部を、悪くなったものから並べる。気づきも同じ', () => {
    const { summary } = from(
      halves({ lines: 20, firstPass: false }, { lines: 500, firstPass: true }),
    );
    const ids = summary.rest.map(({ metric }) => metric.id);
    expect(ids.slice(0, 2)).toEqual(['firstPass', 'lines']);
    expect(ids.toSorted()).toEqual(
      METRICS.map(({ id }) => id)
        .filter((id) => id !== 'wait')
        .toSorted(),
    );
    expect(summary.others.map(({ text }) => text)).toEqual(['待ちの気づき。', '自作の気づき。']);
  });

  test('気づきは、選んだ長さのものだけを出す', () => {
    const texts = (hours: number) => from([], { hours }).summary.others.map(({ text }) => text);
    expect([texts(72), texts(12)]).toEqual([['3 日の気づき。'], []]);
  });

  describe('どこで時間がかかったか', () => {
    const CI = 'CI を待っている';
    const AFTER = 'CI が通った後の待ち';
    const spent = (ci: number, after: number): Partial<PullRow> => ({
      wait: ci + after,
      spent: [
        { state: CI, minutes: ci },
        { state: AFTER, minutes: after },
      ],
    });
    const shown = { shown: ['stalls'] };

    test('選んだ期間とその前の、1 本あたりの分を、長い順に並べる', () => {
      const rows = rowsOf({ pulls: halves(spent(20, 100), spent(30, 10)) });
      expect(spentIn(rows, DAY_1, shown)).toEqual([
        { state: AFTER, last: 100, prev: 10 },
        { state: CI, last: 20, prev: 30 },
      ]);
    });

    test('待っていない PR も 1 本に数えるので、足すとマージまでの平均になる', () => {
      const rows = rowsOf({
        pulls: [
          pull(1, 1, spent(20, 100)),
          pull(2, 2, { wait: 40, spent: [{ state: CI, minutes: 40 }] }),
        ],
      });
      expect(spentIn(rows, DAY_1, shown)).toEqual([
        { state: AFTER, last: 50, prev: null },
        { state: CI, last: 30, prev: null },
      ]);
    });

    test('長く開いていた PR が数本あっても、ふつうの PR の答えは変わらず、別に出る', () => {
      const list = Array.from({ length: 20 }, (_, i) =>
        pull(i + 1, 1, i < 2 ? spent(10, 2000) : spent(20 + i, 5)),
      );
      const rows = rowsOf({ pulls: list });
      expect(spentIn(rows, DAY_1, shown)[0]?.state).toBe(CI);
      expect(tailIn(rows, DAY_1, shown)).toMatchObject({ count: 2, state: AFTER });
      expect(tailIn(rows, DAY_1, shown)?.share).toBeGreaterThan(80);
    });

    test('10 本に届かなければ、長く開いていた 1 割を言わない', () => {
      const list = Array.from({ length: 9 }, (_, i) => pull(i + 1, 1, spent(20, 5)));
      expect(tailIn(rowsOf({ pulls: list }), DAY_1, shown)).toBeNull();
    });

    test('「マージの停滞」を外したレポートでは空', () => {
      const rows = rowsOf({ pulls: halves(spent(20, 100), spent(30, 10)) });
      expect(spentIn(rows, DAY_1, { shown: ['output'] })).toEqual([]);
    });

    const all = (ci: [number, number], after: [number, number]) => [
      { state: CI, last: ci[0], prev: ci[1] } as const,
      { state: AFTER, last: after[0], prev: after[1] } as const,
    ];
    test.each([
      ['遅くなったら、いちばん伸びた所', all([90, 80], [60, 10]), 'slower', 'grew', AFTER],
      ['速くなったら、いちばん縮んだ所', all([90, 100], [10, 60]), 'faster', 'shrank', AFTER],
      ['変わらなければ、いちばん長い所', all([90, 80], [60, 10]), 'same', 'longest', CI],
      ['比べられなければ、いちばん長い所', all([90, 80], [60, 10]), 'unknown', 'longest', CI],
      // 中央値は遅くなったのに、長い 1 本が無くなって平均は縮んだとき
      ['合計が逆に動いたら、言い切らない', all([90, 80], [10, 60]), 'slower', 'longest', CI],
    ] as const)('%s', (_, list, pace, how, state) => {
      expect(whereOf(list, pace)).toMatchObject({ how, top: { state } });
    });

    test('入った PR が無ければ、何も言わない', () => {
      expect(whereOf([], 'same')).toBeNull();
    });
  });
});
