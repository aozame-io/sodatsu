import { describe, expect, test } from 'bun:test';

import { change } from '../src/findings.ts';
import type { Pull } from '../src/github/pulls.ts';
import { checksOf, linksOf, redSpans } from '../src/github/repo.ts';
import { median, percent, quantile } from '../src/math.ts';
import { idleOf, spread } from '../src/plugins/ciTime.ts';
import {
  aiNames,
  categoryNames,
  categoryOf,
  defaultCategories,
  itemsOf,
  kindOf,
  modelOf,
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

describe('CI', () => {
  const run = (
    sha: string,
    start: number,
    conclusion: string,
    branch = 'b',
    headRepo: string | null = 'a/b',
  ) => ({
    sha,
    branch,
    headRepo,
    start,
    end: start + 1,
    conclusion,
  });

  test('赤かった区間は、落ちてから次に通るまで。続けて落ちても 1 つ', () => {
    const runs = [
      run('a', 0, 'failure'),
      run('b', 60_000, 'failure'),
      run('c', 600_000, 'success'),
    ];
    expect(redSpans(runs)).toEqual([{ from: 1, minutes: 10 }]);
    expect(redSpans([run('a', 0, 'failure'), run('b', 5, 'cancelled')])).toEqual([
      { from: 1, minutes: null },
    ]);
  });

  const pull = (
    number: number,
    shas: string[],
    span: [number, number | null],
    branch = `b${number}`,
    headRepo = 'a/b',
  ) => {
    const [created, closed] = span;
    return {
      number,
      shas,
      branch,
      headRepo,
      created,
      closed,
      merged: closed,
      mergeSha: `m${number}`,
    } as Pull;
  };

  test('CI の回は、コミットの sha で PR に結ぶ', () => {
    // どの PR も、同じ名前のブランチから出ている
    const checks = checksOf(
      [pull(1, ['x'], [0, 9], 'b'), pull(2, ['y'], [0, 9], 'b'), pull(3, ['z'], [0, 9], 'b')],
      [run('m2', 0, 'failure')],
      [
        run('x', 0, 'failure'),
        run('x', 1, 'success'),
        run('y', 2, 'success'),
        run('z', 3, 'cancelled'),
      ],
    );
    expect(checks.get(1)).toEqual({ fails: 1, brokeMain: null });
    expect(checks.get(2)).toEqual({ fails: 0, brokeMain: true });
    expect(checks.get(3)).toEqual({ fails: null, brokeMain: null });
  });

  test('同じコミットが後の PR にも入っていたら、走ったときに開いていた PR に結ぶ', () => {
    const pulls = [pull(1, ['x'], [0, 10]), pull(2, ['x', 'y'], [20, null])];
    const checks = checksOf(pulls, [], [run('x', 5, 'failure'), run('y', 25, 'success')]);
    expect(checks.get(1)?.fails).toBe(1);
    expect(checks.get(2)?.fails).toBe(0);
  });

  test('両方とも開いていたら、その回が走ったブランチの PR に結ぶ', () => {
    // 2 は 1 の上に積んだ PR
    const pulls = [pull(1, ['x'], [0, 30]), pull(2, ['x', 'y'], [3, 30])];
    const runs = [run('x', 5, 'failure', 'b1'), run('y', 6, 'success', 'b2')];
    expect(checksOf(pulls, [], runs).get(1)?.fails).toBe(1);
    expect(checksOf(pulls, [], runs).get(2)?.fails).toBe(0);
    const own = checksOf(pulls, [], [run('x', 5, 'failure', 'b2')]);
    expect([own.get(1)?.fails, own.get(2)?.fails]).toEqual([null, 1]);
  });

  test('force-push で消えたコミットの回は、走ったときに同じブランチから開いていた PR に結ぶ', () => {
    const pulls = [
      pull(1, ['x'], [0, 10], 'b'),
      pull(2, ['y'], [20, null], 'b'),
      pull(3, ['z'], [20, null], 'b', 'fork/b'),
    ];
    const linked = (...runs: ReturnType<typeof run>[]) =>
      [...checksOf(pulls, [], runs)]
        .filter(([, { fails }]) => fails === 1)
        .map(([number]) => number);
    expect(linked(run('gone', 5, 'failure'))).toEqual([1]);
    expect(linked(run('gone', 25, 'failure'))).toEqual([2]);
    expect(linked(run('gone', 25, 'failure', 'b', 'fork/b'))).toEqual([3]);
    // 開いている PR が無い、別のフォーク、別のブランチ
    expect(
      linked(
        run('gone', 15, 'failure'),
        run('gone', 25, 'failure', 'b', 'other/b'),
        run('gone', 25, 'failure', 'c'),
      ),
    ).toEqual([]);
    // 同じブランチから 2 本開いていれば、決めない
    const two = checksOf(
      [pull(1, ['x'], [0, 9], 'b'), pull(2, ['y'], [0, 9], 'b')],
      [],
      [run('gone', 5, 'failure')],
    );
    expect([...two.values()].map(({ fails }) => fails)).toEqual([null, null]);
  });

  test('コミットが PR に残っていれば、同じブランチの別の PR が開いていても、コミットのほうに結ぶ', () => {
    const by = (pulls: Pull[], ...runs: ReturnType<typeof run>[]) =>
      linksOf(pulls, runs).map((link) => [link.pull, link.by]);
    // b を使い回した。1 のコミットの回と、2 の消えたコミットの回
    const reused = [pull(1, ['x'], [0, 10], 'b'), pull(2, ['y'], [12, null], 'b')];
    expect(
      by(reused, run('x', 5, 'success'), run('y', 15, 'success'), run('gone', 15, 'success')),
    ).toEqual([
      [1, 'sha'],
      [2, 'sha'],
      [2, 'branch'],
    ]);
    // ブランチの名前を変えた PR は、コミットで分かる
    expect(by([pull(1, ['x'], [0, 30], 'new')], run('x', 5, 'success', 'old'))).toEqual([
      [1, 'sha'],
    ]);
    // 1 を閉じた後、同じコミットで 2 を出し、force-push した。x は 1 にしか残っていないが、15 に走ったのは 2 の CI
    expect(by(reused, run('x', 15, 'success'))).toEqual([[2, 'branch']]);
    // PR ができる前の回は、読んでいない PR のもの
    expect(by([pull(2, ['x'], [12, null], 'b')], run('x', 5, 'success'))).toEqual([]);
    // 同じ名前のブランチが、うちとフォークの両方から開いている
    const forks = [
      pull(1, ['x'], [0, 30], 'main', 'one/b'),
      pull(2, ['y'], [0, 30], 'main', 'two/b'),
    ];
    expect(
      by(
        forks,
        run('gone', 5, 'success', 'main', 'two/b'),
        run('gone', 5, 'success', 'main', 'a/b'),
      ),
    ).toEqual([[2, 'branch']]);
  });

  test('走ったときの PR を読んでいなければ、同じコミットの別の PR には付けない', () => {
    const checks = checksOf([pull(2, ['x'], [20, 30])], [], [run('x', 5, 'failure', 'b1')]);
    expect(checks.get(2)?.fails).toBeNull();
    // 閉じた直後に始まった回は、ブランチで分かる
    const late = checksOf([pull(2, ['x'], [20, 30])], [], [run('x', 31, 'failure', 'b2')]);
    expect(late.get(2)?.fails).toBe(1);
  });
});

describe('CI の時間', () => {
  const job = (start: number, end: number) => ({
    name: '',
    queued: 0,
    start,
    end,
    conclusion: '',
    failedStep: null,
    runner: [],
  });

  test('何も動いていない時間は、重なったジョブを 2 回数えない', () => {
    expect(idleOf(0, 100, [job(10, 50), job(20, 30), job(60, 90)])).toBe(30);
    expect(idleOf(0, 100, [])).toBe(100);
    expect(idleOf(0, 100, [job(0, 120)])).toBe(0);
  });

  test('回を選ぶときは、端から端まで同じ間隔で取り、同じものを 2 回取らない', () => {
    const items = Array.from({ length: 51 }, (_, i) => i);
    const chosen = spread(items, 50);
    expect([chosen[0], chosen.at(-1), new Set(chosen).size]).toEqual([0, 50, 50]);
    expect(spread([1, 2], 50)).toEqual([1, 2]);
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
