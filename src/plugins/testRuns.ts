/** テスト結果を、回と、テストごとにまとめる。 */
import type { ResultData, TestData, Ratio } from '../data/types.ts';
import { median, sum } from '../math.ts';

/** 表に出すテストの数 */
export const MOST = 10;

/** CI の 1 回。いくつもの成果物に分かれていても、まとめて 1 つ */
export type Run = { at: number; tests: number; skipped: number; seconds: number };

type Named = TestData & { key: string };
/** 同じ名前のテストが 1 回の中に 2 つあれば、別のものとして番号を付ける */
export function named(tests: readonly TestData[]): Named[] {
  const seen = new Map<string, number>();
  return tests.map((test) => {
    const name = [test.suite, test.name].filter(Boolean).join(' › ');
    const count = (seen.get(name) ?? 0) + 1;
    seen.set(name, count);
    return { ...test, key: count === 1 ? name : `${name}（${count} つ目）` };
  });
}

type Tried = { sha: string | null; source: string; tests: Named[] };

/** CI の 1 回をやり直すと、同じ名前の成果物がもう 1 つできる。数えるのは後のほうだけ */
export function runOf(results: readonly (ResultData & Tried)[]): Run {
  const latest = [...new Map(results.map((one) => [one.source, one])).values()];
  const every = latest.flatMap(({ tests }) => tests);
  // 環境を変えて同じテストを走らせたものは、1 つと数える
  const names = Map.groupBy(every, ({ key }) => key);
  return {
    at: Math.max(...latest.map(({ createdAt }) => createdAt)),
    tests: names.size,
    skipped: [...names.values()].filter((same) => same.every(({ status }) => status === 'skipped'))
      .length,
    seconds: sum(every.map(({ seconds }) => seconds ?? 0)),
  };
}

/** 同じコミットで、通ったことも落ちたこともあるテスト。コードが同じなので、揺れたのはテストか環境 */
export function flakyOf(results: readonly Tried[]): Data['flaky'] {
  const found = new Map<string, { commits: Set<string>; runs: number }>();
  const tried = new Map<string, Set<TestData['status']>>();
  results.forEach((result, i) => {
    const { sha, source } = result;
    result.tests.forEach(({ key, status }) => {
      if (status === 'skipped') return;
      const own = found.get(key) ?? { commits: new Set(), runs: 0 };
      found.set(key, own);
      own.runs += 1;
      const commit = sha ?? `${i}`;
      const place = JSON.stringify([commit, source, key]);
      const had = tried.get(place) ?? new Set();
      tried.set(place, had.add(status));
      if (had.has('flaky') || (had.has('passed') && had.has('failed'))) own.commits.add(commit);
    });
  });
  return [...found]
    .flatMap(([name, { commits, runs }]) =>
      commits.size === 0 ? [] : [{ name, commits: commits.size, runs }],
    )
    .toSorted((a, b) => b.commits - a.commits || a.runs - b.runs);
}

export function slowOf(results: readonly Tried[]): Data['slow'] {
  const took = Map.groupBy(
    results.flatMap(({ tests }) =>
      tests.filter(({ status, seconds }) => status !== 'skipped' && seconds !== null),
    ),
    ({ key }) => key,
  );
  return [...took]
    .map(([name, same]) => ({
      name,
      seconds: median(same.map(({ seconds }) => seconds ?? 0)) ?? 0,
      runs: same.length,
    }))
    .filter(({ seconds }) => seconds > 0)
    .toSorted((a, b) => b.seconds - a.seconds)
    .slice(0, MOST);
}

type Coverage = { at: number; lines: Ratio; branches: Ratio | null };
export type Data = {
  /** 既定ブランチの回だけか */
  main: boolean;
  /** 読んだ回の数。ブランチは問わない */
  read: number;
  runs: Run[];
  /** 成果物の名前ごと。通った行の多い順。一部の環境でだけ走らせたものは、行が多くても割合が低い */
  coverage: { source: string; points: Coverage[] }[];
  flaky: { name: string; commits: number; runs: number }[];
  slow: { name: string; seconds: number; runs: number }[];
  /** slow を、いつの回から選んだか */
  slowIn: string;
};
