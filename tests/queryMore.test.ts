import { describe, expect, test } from 'bun:test';

import { answer } from '../src/bi/answer.ts';
import { formulaOf } from '../src/bi/formula.ts';
import type { Query } from '../src/bi/query.ts';
import { readQuery } from '../src/bi/readQuery.ts';
import { DAY } from '../src/time.ts';
import { context, NOW, pulls, runs } from './bi.ts';

const ask = (query: Query) => answer([pulls, runs], query, context);
const count = { how: 'count' } as const;

describe('表の結びつけ', () => {
  const join = { table: 'runs', left: 'number', right: 'pull' } as const;
  test('相手が何行あっても、左の行は 1 回だけ数える', () => {
    expect(ask({ table: 'pulls', join, measure: count }).series[0]?.values).toEqual([4]);
    expect(
      ask({ table: 'pulls', join, measure: { how: 'sum', column: 'lines' } }).series[0]?.values,
    ).toEqual([460]);
  });
  test('相手の列は、相手の行ごとに数える。番号が同じでも、別のリポジトリとはつながない', () => {
    const measure = { how: 'sum', column: 'runs.minutes' } as const;
    expect(ask({ table: 'pulls', join, measure }).series[0]?.values).toEqual([65]);
    const field = { id: 'twice', title: '倍', formula: '[runs.minutes] * 2' };
    expect(
      ask({ table: 'pulls', join, fields: [field], measure: { how: 'sum', column: 'twice' } })
        .series[0]?.values,
    ).toEqual([130]);
  });
  test('同じ相手につながる行が何行あっても、相手の値は 1 回だけ数える', () => {
    const back = { table: 'pulls', left: 'pull', right: 'number' };
    const measure = { how: 'sum', column: 'pulls.lines' } as const;
    // PR 1（100 行）に 3 回、PR 2（300 行）に 1 回
    expect(ask({ table: 'runs', join: back, measure }).series[0]?.values).toEqual([400]);
  });
  test('相手の列で分ける', () => {
    const back = { table: 'pulls', left: 'pull', right: 'number' };
    const { groups, series } = ask({
      table: 'runs',
      join: back,
      measure: count,
      by: 'pulls.kind',
    });
    expect(groups.map(({ label }, i) => [label, series[0]?.values[i]])).toEqual([
      ['機能', 4],
      ['なし', 1],
    ]);
  });
});

describe('計算の項目', () => {
  const run = (formula: string, row = pulls.rows[1] ?? []) => {
    const { run: go } = formulaOf(formula, pulls.columns, 0);
    return go(row);
  };
  test('順番と、かっこ', () => {
    expect(run('1 + 2 * 3 - 4 / 2')).toBe(5);
    expect(run('(1 + 2) * -3')).toBe(-9);
    expect(run('10 - 3 - 2')).toBe(5);
    expect(run('1 < 2 and not (2 > 3) or false')).toBe(true);
  });
  test('列は、名前でも id でも読める', () => {
    expect(run('[行数] / [lines]')).toBe(1);
    expect(run('hours([開いた時刻], [マージした時刻])')).toBe(24);
    expect(run('if([行数] > 200, "大きい", "ふつう")')).toBe('大きい');
    expect(run('join([種類], "/", [番号])')).toBe('機能/2');
  });
  test('空の値と 0 で割ったものは、0 にせず空にする', () => {
    expect(run('[行数] / 0')).toBeNull();
    expect(run('hours([開いた時刻], [マージした時刻])', pulls.rows[4])).toBeNull();
    expect(run('fill(hours([開いた時刻], [マージした時刻]), 0)', pulls.rows[4])).toBe(0);
    expect(run('empty([マージした時刻])', pulls.rows[4])).toBe(true);
  });
  test('単位は、足し引きと、ただの数との掛け算で残る', () => {
    const unit = (formula: string) => formulaOf(formula, pulls.columns, 0).unit;
    expect(unit('[行数] * 2')).toBe('行');
    expect(unit('[行数] / [行数]')).toBeUndefined();
    expect(unit('hours([開いた時刻], [マージした時刻])')).toBe('時間');
  });
  test('間違いは、どこがどう違うかを言う', () => {
    expect(() => run('[無い列] + 1')).toThrow('「無い列」という列は、この表に無い');
    expect(() => run('1 +')).toThrow('途中で終わっている');
    expect(() => run('[種類] + 1')).toThrow('文字ではなく数を渡す');
    expect(() => run('1 2')).toThrow('3 文字目の「2」が余っている');
    expect(() => run('constructor(1)')).toThrow('という関数は無い');
    expect(() => run('if(true, 1, "a")')).toThrow('同じ種類にする');
    expect(() => run('(1')).toThrow('「)」が足りない');
    expect(() => run('1 ; 2')).toThrow('3 文字目の「;」が読めない');
  });
  test('項目で分けたり数えたりできる', () => {
    const { groups, series } = ask({
      table: 'pulls',
      measure: count,
      by: 'size',
      fields: [{ id: 'size', title: '大きさ', formula: 'if([行数] >= 100, "大", "小")' }],
      filters: [{ column: 'size', is: 'eq', value: '大' }],
    });
    expect(groups.map(({ label }) => label)).toEqual(['大']);
    expect(series[0]?.values).toEqual([2]);
  });
});

describe('数えた後の計算', () => {
  const base = { table: 'pulls', measure: count, by: 'merged', every: 'day' } as const;
  test('累計は、最後が全部の数になる', () => {
    expect(ask({ ...base, after: 'running' }).series[0]?.values.at(-1)).toBe(4);
  });
  test('割合は、足すと 100 になる', () => {
    const { series, unit } = ask({ table: 'pulls', measure: count, by: 'kind', after: 'part' });
    expect(unit).toBe('%');
    expect(series[0]?.values).toEqual([50, 50]);
    const split = ask({
      table: 'pulls',
      measure: count,
      by: 'repo',
      split: 'kind',
      after: 'part',
    });
    expect(split.series.map(({ values }) => values)).toEqual([
      [66.7, 0],
      [33.3, 100],
    ]);
  });
  test('1 つ前との差は、最初だけ空になる', () => {
    expect(ask({ ...base, after: 'change' }).series[0]?.values.slice(-3)).toEqual([-1, 2, -1]);
  });
  test('中央値の割合のような、意味の無い組み合わせは断る', () => {
    const measure = { how: 'median', column: 'lines' } as const;
    expect(() => ask({ table: 'pulls', measure, by: 'kind', after: 'part' })).toThrow(
      '件数か合計でだけ',
    );
  });
});

describe('残した問い合わせを読む', () => {
  test('書いたものを読むと、同じものになる', () => {
    const query: Query = {
      table: 'pulls',
      measure: { how: 'median', column: 'lines', title: '大きさ' },
      by: 'merged',
      every: 'week',
      split: 'kind',
      filters: [
        { column: 'kind', is: 'in', value: ['機能', null] },
        { column: 'merged', is: 'filled' },
      ],
      fields: [{ id: 'f1', title: '倍', formula: '[行数] * 2', unit: '行' }],
      join: { table: 'runs', left: 'number', right: 'pull' },
      order: 'big',
      limit: 5,
      after: 'moving',
      compare: true,
      time: null,
    };
    expect(readQuery(structuredClone(query))).toEqual(query);
  });
  test('間違いは、文にして投げる', () => {
    expect(() => readQuery({ table: 'pulls', group: 'kind' })).toThrow('「group」という設定は無い');
    expect(() => readQuery({ table: 'pulls', measure: { how: 'sum' } })).toThrow('column が要る');
    expect(() => readQuery({ table: 'pulls', limit: 0 })).toThrow('1 から 200 まで');
  });
});

describe('比べると書いていないときの、その前の期間', () => {
  const beside = { ...context, beside: true as const };
  const askBeside = (query: Omit<Query, 'table'>, tables = [pulls]) =>
    answer(tables, { table: 'pulls', ...query }, beside);
  test('大きさの順が前の期間で違っても、同じ組の数字が並ぶ', () => {
    const [kind, lines] = [3, 4];
    const [first = []] = pulls.rows;
    const old = (name: string, daysAgo: number) =>
      first
        .with(1, NOW - daysAgo * DAY)
        .with(2, NOW - daysAgo * DAY)
        .with(kind, name)
        .with(lines, 1);
    // いまは機能 2・直し 2・文書は未マージ。前は、直し 3・機能 1・消えた組 4
    const rows = [
      ...pulls.rows,
      ...[8, 9].map((days) => old('直し', days + 0.1)),
      ...[8, 9, 10, 11].map((days) => old('消えた組', days + 0.2)),
    ];
    const got = askBeside({ measure: { how: 'count' }, by: 'kind' }, [{ ...pulls, rows }]);
    const table = Object.fromEntries(
      got.groups.map(({ label }, i) => [label, got.series.map(({ values }) => values[i])]),
    );
    expect(table).toEqual({ 機能: [2, 1], 直し: [2, 3] });
    expect(got.series.map(({ before }) => before === true)).toEqual([false, true]);
    expect(got.notes).toEqual([]);
  });
  test('重ならない分け方では、足さない', () => {
    expect(askBeside({ measure: count, by: 'created', every: 'day' }).series).toHaveLength(1);
    expect(askBeside({ measure: count, by: 'kind', after: 'part' }).series).toHaveLength(1);
    expect(askBeside({ measure: count, by: 'merged', every: 'day' }).series).toHaveLength(2);
  });
});
