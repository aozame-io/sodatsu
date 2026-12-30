import { describe, expect, test } from 'bun:test';

import { change } from '../src/findings.ts';
import { median, percent, quantile } from '../src/math.ts';
import {
  aiNames,
  categoryNames,
  categoryOf,
  defaultCategories,
  itemsOf,
  kindOf,
  modelOf,
  sortOf,
  viewpointOf,
  weightOf,
} from '../src/rules.ts';
import { floor, minutes, pickBucket, short, stamp } from '../src/time.ts';

describe('数え方', () => {
  test('重さ: 行かファイルのどちらかが大きければ大、両方小さいときだけ小', () => {
    expect(weightOf(1, 1000)).toBe('大');
    expect(weightOf(30, 10)).toBe('大');
    expect(weightOf(5, 199)).toBe('小');
    expect(weightOf(6, 199)).toBe('中');
    expect(weightOf(5, 200)).toBe('中');
  });

  test('観点: 絵文字か、feat: などの接頭辞。ただの単語では決めない', () => {
    expect(viewpointOf('✨ 足す')).toBe('機能');
    expect(viewpointOf('feat(ui): add')).toBe('機能');
    expect(viewpointOf('fix!: crash')).toBe('不具合の直し');
    expect(viewpointOf('Feature flags cleanup')).toBe('その他');
    expect(viewpointOf('⬆️ Bump x')).toBe('依存関係');
    expect(kindOf('Something', ['bug'])).toBe('直し');
    expect(kindOf('📝 docs', ['bug'])).toBe('その他');
    expect(kindOf('ただの題名', ['docs'])).toBeNull();
  });

  test('種類: 設定の kind が先。書いていなければ、題名の印とラベルで決める', () => {
    const own = [
      { name: 'リリース', title: /^v\d/u },
      { name: '直した', title: /直す/u, kind: '直し' as const },
      { name: '足した', labels: ['add'], kind: '機能' as const },
    ];
    const of = (title: string, labels: string[] = []) => sortOf({ title, labels }, own);
    expect(of('字を直す')).toEqual({ kind: '直し', viewpoint: '不具合の直し' });
    expect(of('表', ['add'])).toEqual({ kind: '機能', viewpoint: '機能' });
    expect(of('💄 色を直す')).toEqual({ kind: '直し', viewpoint: '見た目・UI' });
    expect(of('v1 で直す')).toEqual({ kind: null, viewpoint: 'その他' });
    expect(of('🐛 閉じる')).toEqual({ kind: '直し', viewpoint: '不具合の直し' });
  });

  test('改善項目: 変更内容の節の、外側の箇条書きだけ。下の見出しは節の中', () => {
    const body = '## 変更内容\n\n### 画面\n- a\n  - a1\n- b\n\n### 中身\n* c\n\n## 確認\n- x';
    expect(itemsOf(body)).toBe(3);
    expect(itemsOf('本文だけ')).toBe(1);
  });

  test('ファイルの分け方: 上から順に当てる', () => {
    const of = (path: string) => categoryOf(path, defaultCategories);
    expect(of('bun.lock')).toBe('生成物・取り込み');
    expect(of('src/vendor/x.js')).toBe('生成物・取り込み');
    expect(of('src/a.test.ts')).toBe('テスト・計測');
    expect(of('src/a.ts')).toBe('製品コード');
    expect(of('README.md')).toBe('ドキュメント');
    expect(of('mise.toml')).toBe('その他');
    expect(categoryNames(defaultCategories).at(-1)).toBe('生成物・取り込み');
  });

  test('AI の名前: Co-authored-by だけを見る。人の名前は数えない', () => {
    expect(aiNames('Claude を足す\n\nCo-Authored-By: Alice <a@example.com>')).toEqual([]);
    expect(modelOf('x\n\nCo-Authored-By: Claude Opus 5 <x@example.com>')).toBe('Claude Opus 5');
    expect(modelOf('x\n\nCo-authored-by: Claude <x@example.com>')).toBe('Claude（モデル名なし）');
    expect(modelOf('x')).toBe('記載なし');
  });

  test('数のまとめ方: 空なら null', () => {
    expect(median([3, 1, 2, 10])).toBe(2.5);
    expect(quantile([1, 2, 3, 4, 5], 0.75)).toBe(4);
    expect(median([])).toBeNull();
    expect(percent(1, 3)).toBe(33.3);
    expect(percent(0, 0)).toBeNull();
  });
});

describe('変わった所', () => {
  const base = { label: '割合', kind: 'percent', unit: '%', better: 'up' } as const;
  const side = (value: number, count = 20) => ({ value, count });

  test('割合は 10 ポイントから取り上げ、良い向きかどうかを付ける', () => {
    expect(change({ ...base, last: side(71), prev: side(80) }, '7日')).toBeNull();
    expect(change({ ...base, last: side(70), prev: side(80) }, '7日')?.tone).toBe('bad');
    expect(change({ ...base, last: side(90), prev: side(80) }, '7日')).toEqual({
      tone: 'good',
      compared: true,
      text: '割合が、80%から90%に上がった（直近7日 20 本、その前 20 本）。',
    });
  });

  test('数が少なければ、変化とは言わない', () => {
    expect(change({ ...base, last: side(0, 3), prev: side(100) }, '7日')?.tone).toBe('thin');
    expect(
      change({ ...base, last: { value: null, count: 0 }, prev: { value: null, count: 0 } }, '7日'),
    ).toBeNull();
  });

  test('時間や行数は 1.5 倍から。ただし、差が小さすぎるものは取り上げない', () => {
    const amount = {
      label: '待ち',
      kind: 'amount',
      unit: '分',
      better: 'down',
      least: 10,
    } as const;
    expect(change({ ...amount, last: side(2), prev: side(1) }, '7日')).toBeNull();
    expect(change({ ...amount, last: side(140), prev: side(100) }, '7日')).toBeNull();
    expect(change({ ...amount, last: side(150), prev: side(100) }, '7日')?.tone).toBe('bad');
    expect(change({ ...amount, last: side(0), prev: side(0) }, '7日')).toBeNull();
  });
});

describe('時刻', () => {
  const at = Date.parse('2026-12-23T16:30:00Z'); // 日本では 24 日（木）の 01:30

  test('ずれを付けて書き、その土地の時・日・月曜で切る', () => {
    expect(stamp(at, 9)).toBe('2026-12-24T01:30:00+09:00');
    expect(stamp(at, -3.5)).toBe('2026-12-23T13:00:00-03:30');
    expect(stamp(floor(at, 'hour', 9), 9)).toBe('2026-12-24T01:00:00+09:00');
    expect(stamp(floor(at, 'day', 9), 9)).toBe('2026-12-24T00:00:00+09:00');
    expect(stamp(floor(at, 'week', 9), 9)).toBe('2026-12-21T00:00:00+09:00');
    expect(short(at, 'hour', 9)).toBe('12/24 01時');
  });

  test('区切りは期間の長さから決める', () => {
    expect(minutes(0, 90_000)).toBe(1.5);
    expect(pickBucket(Date.parse('2026-01-01'), Date.parse('2026-01-05'))).toBe('hour');
    expect(pickBucket(Date.parse('2026-01-01'), Date.parse('2026-03-01'))).toBe('day');
    expect(pickBucket(Date.parse('2025-01-01'), Date.parse('2026-03-01'))).toBe('week');
  });
});
