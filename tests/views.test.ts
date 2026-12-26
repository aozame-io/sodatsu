import { describe, expect, test } from 'bun:test';

import { rowsBy } from '../src/client/hours.ts';
import { LIMITS } from '../src/findings.ts';
import { GROUPS, standard } from '../src/index.ts';
import { keysOf } from '../src/keys.ts';
import { HOUR } from '../src/time.ts';
import { compare, compareAll } from '../src/view/compare.ts';
import { metricOf, partsOf } from '../src/view/metrics.ts';
import { ROLES } from '../src/view/roles.ts';
import { screenOf } from '../src/view/screen.ts';
import { themesOf } from '../src/view/themes.ts';
import { readView, type View, viewText } from '../src/view/view.ts';
import { screen, rowsOf, pull, NOW, choices, period } from './rows.ts';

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
    expect(compare(rows, metricOf('wait'), 24, LIMITS).finding?.tone).toBe('bad');
    expect(compare(rows, metricOf('wait'), 24, { ...LIMITS, ratio: 1.6 }).finding).toBeNull();
    expect(compare(rows, metricOf('wait'), 24, { ...LIMITS, count: 13 }).finding?.tone).toBe(
      'thin',
    );
  });

  test('悪くなったものを先に並べる', () => {
    expect(compareAll(rows, 24, LIMITS)[0]?.metric.id).toBe('wait');
  });

  test('棒の本数を足すと、直近とその前の数になる', () => {
    const { last, prev } = compare(rows, metricOf('merged'), 24, LIMITS);
    const bars = rows.numbers['24']?.merged.bars ?? [];
    const count = (from: number): number =>
      bars.slice(from, from + partsOf(24)).reduce((s, b) => s + b.count, 0);
    expect([count(0), count(partsOf(24))]).toEqual([prev.count, last.count]);
  });
});

test('時間の行: 赤い区間は時間の境目で切り、今より先には延ばさない', () => {
  const from = Date.UTC(2026, 0, 10, 10, 40);
  const hours = rowsBy(
    rowsOf({ first: from, red: [{ repo: 'acme/web', from, to: null }], pulls: [pull(1, 1)] }),
    'hour',
  );
  expect(hours.map((h) => h.red.map((r) => (r.to - r.from) / 60_000))).toEqual([[30], [60], [20]]);
  expect(hours.map((h) => h.pulls.length)).toEqual([0, 1, 0]);
});

test('長いリポジトリでは、1 日を 1 行にする', () => {
  const days = rowsBy(rowsOf({ first: NOW - 48 * HOUR, pulls: [pull(1, 1), pull(2, 30)] }), 'day');
  expect(days.map((d) => d.pulls.map(({ number }) => number))).toEqual([[1], [2], []]);
});

describe('設定の view', () => {
  test('省いたものは既定になる。パネルは名前だけでもよい', () => {
    expect(readView({ panels: ['wait', 'report:output'] }, choices)).toEqual({
      pages: ['digest', 'board', 'timeline', 'explore', 'report'],
      role: null,
      hours: 24,
      limits: LIMITS,
      goals: {},
      panels: [{ id: 'wait' }, { id: 'report:output' }],
    });
  });

  test('立場を選ぶと、最初のパネルが決まる。自分で書いたパネルがあれば、そちらを使う', () => {
    const all = { ...choices, plugins: ['ci-falls', 'ai-work'], shown: ['ci-falls'] };
    const ids = (input: object, from = all) => readView(input, from).panels.map(({ id }) => id);
    expect(ids({ role: 'solo' })).toContain('report:ci-falls');
    // 使っていない指標は節ごと出ないので、最初の形にも入れない
    expect(ids({ role: 'solo' })).not.toContain('report:ai-work');
    expect(ids({ role: 'solo', panels: ['wait'] })).toEqual(['wait']);
    // PR の題名が要るものは、公開向けには入れない
    expect(ids({ role: 'solo' })).toContain('falls');
    expect(ids({ role: 'solo' }, { ...all, rows: false })).not.toContain('falls');
  });

  test('どの立場の形も、付いてくる指標だけで組める', () => {
    const names = standard({ with: 'all' }).map(({ name }) => name);
    const all = { ...choices, plugins: names, shown: names };
    keysOf(ROLES).forEach((id) => {
      const { role, panels } = readView({ role: id }, all);
      expect(role).toBe(id);
      expect(panels).toEqual([...ROLES[id].panels]);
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
    [{ role: 'boss' }, 'role「boss」は無い。あるもの: solo'],
    [{ window: 24 }, '「window」という設定は無い'],
    [[], '{ } で囲む'],
  ])('間違いを文で返す: %j', (input, message) => {
    expect(() => readView(input, choices)).toThrow(message);
  });

  test('画面では、数字の用意がある長さだけを選べる', () => {
    const { choices: made } = screen(rowsOf({}));
    expect(readView({ hours: 12 }, made).hours).toBe(12);
    expect(() => readView({ hours: 13 }, made)).toThrow('6、12、24、36 のどれか');
  });
});

describe('「めくる」の並べ方', () => {
  // 直近だけ待ちが長く、行が多く、CI が落ちている
  const pulls = Array.from({ length: 24 }, (_, i) =>
    pull(
      i,
      i < 12 ? 1 + i : 25 + i,
      i < 12 ? { wait: 300, lines: 500, firstPass: i > 1 } : { wait: 20, firstPass: true },
    ),
  );
  const from = (own: Partial<View> = {}) => {
    const made = screenOf(
      rowsOf({ pulls }),
      period,
      readView({}, choices),
      choices,
      [
        { tone: 'neutral', text: '自作の気づき。', plugin: 'mine' },
        { tone: 'neutral', text: '待ちの気づき。', plugin: 'stalls' },
      ],
      [
        { plugin: 'mine', group: '自分の分類' },
        { plugin: 'stalls', group: '速さ' },
      ],
      0,
    );
    return themesOf(made, { ...made.view, ...own });
  };

  test('同じ分類の変化は 1 枚にまとめ、悪くなったものがある分類を先に出す', () => {
    const { list, bad } = from();
    expect(list.map(({ group }) => group)).toEqual([
      '速さ',
      '量と大きさ',
      'CI と品質',
      '自分の分類',
    ]);
    expect(list[0]?.others.map(({ text }) => text)).toEqual(['待ちの気づき。']);
    expect(bad).toBe(3);
  });

  test('立場を選ぶと、その分類が先になる。出るものは変わらない', () => {
    const { list } = from({ role: 'ci' });
    expect(list[0]?.group).toBe('CI と品質');
    expect(list.map(({ group }) => group).toSorted()).toEqual(
      from()
        .list.map(({ group }) => group)
        .toSorted(),
    );
  });

  test('レポートと違う長さで比べているときは、レポートの気づきを混ぜない', () => {
    expect(from({ hours: 12 }).list.flatMap(({ others }) => others)).toEqual([]);
  });
});
