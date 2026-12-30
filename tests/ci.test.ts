import { describe, expect, test } from 'bun:test';

import { checksOf, linksOf } from '../src/github/links.ts';
import type { Pull } from '../src/github/pulls.ts';
import { lastOf, redSpans } from '../src/github/runs.ts';
import { idleOf, spread } from '../src/plugins/ciJobs.ts';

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
    id: 0,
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

  test('最後に終わったジョブに、結果を待つだけのすぐ終わるジョブを数えない', () => {
    const [long, short] = [job(0, 300_000), job(0, 200_000)];
    const gate = { ...job(303_000, 308_000), queued: 301_000 };
    expect(lastOf([gate, short, long])).toBe(long);
    // 長いジョブを待ってから動く、長いジョブは数える
    const deploy = { ...job(303_000, 400_000), queued: 301_000 };
    expect(lastOf([long, deploy])).toBe(deploy);
    // どれもすぐ終わる CI では、その中の最後
    const [a, b] = [job(0, 20_000), job(0, 30_000)];
    expect(lastOf([a, b])).toBe(b);
    expect(lastOf([])).toBeUndefined();
  });

  test('回を選ぶときは、端から端まで同じ間隔で取り、同じものを 2 回取らない', () => {
    const items = Array.from({ length: 51 }, (_, i) => i);
    const chosen = spread(items, 50);
    expect([chosen[0], chosen.at(-1), new Set(chosen).size]).toEqual([0, 50, 50]);
    expect(spread([1, 2], 50)).toEqual([1, 2]);
  });
});
