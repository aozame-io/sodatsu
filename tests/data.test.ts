import { describe, expect, test } from 'bun:test';

import { type Api, ApiError, RateLimitError, readAnswer, retrying } from '../src/github/client.ts';
import { ago, NOW } from './fakeGitHub.ts';
import { open, pulls, gaps, only } from './openData.ts';
import { temp } from './temp.ts';

describe('API の断られ方', () => {
  const answer = (status: number, headers: Record<string, string> = {}, body = '{}') => ({
    status,
    body,
    header: (name: string) => headers[name] ?? null,
  });
  const thrown = (given: ReturnType<typeof answer>): unknown => {
    try {
      return readAnswer('x', given, NOW);
    } catch (error) {
      return error;
    }
  };

  test('回数の上限と、権限が無いのを、同じ 403 でも分ける', () => {
    const reset = String(NOW / 1000 + 600);
    const spent = thrown(answer(403, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': reset }));
    expect(spent).toBeInstanceOf(RateLimitError);
    expect((spent as RateLimitError).at).toBe(NOW + 600_000);
    expect((thrown(answer(403, { 'retry-after': '30' })) as RateLimitError).at).toBe(NOW + 30_000);
    const denied = thrown(answer(403, { 'x-ratelimit-remaining': '4000' }, 'not accessible'));
    expect(denied).toBeInstanceOf(ApiError);
    expect(denied).not.toBeInstanceOf(RateLimitError);
  });

  test('短い待ちは待ち、長い待ちは wait のときだけ待つ', async () => {
    const run = async (minutes: number, wait: boolean) => {
      const rested: number[] = [];
      let first = true;
      const api = retrying(
        async (path) => {
          if (!first) return 'ok';
          first = false;
          throw new RateLimitError(403, path, NOW + minutes * 60_000);
        },
        { wait, pause: 0, now: () => NOW, rest: async (ms) => rested.push(ms) },
      );
      return { got: await api('x').catch(() => 'stopped'), rested };
    };
    expect(await run(1, false)).toEqual({ got: 'ok', rested: [60_000] });
    expect(await run(30, false)).toEqual({ got: 'stopped', rested: [] });
    expect(await run(30, true)).toEqual({ got: 'ok', rested: [1_800_000] });
  });
});

describe('取りこぼし', () => {
  test('CI の実行は 1,000 回を越えても全部読む', async () => {
    const { data } = await open({
      pulls: pulls(3, { ci: Array.from({ length: 500 }, () => 'success' as const) }),
    });
    expect(await data.runs()).toHaveLength(1500);
    expect(gaps(data.coverage(), 'runs')).toBe('');
  });

  test('GitHub が後から動かした終わりの時刻は、ジョブの終わりで直す。ジョブも消えていれば、分からないとする', async () => {
    const moved =
      (api: Api): Api =>
      async (path) => {
        if (/actions\/runs\/2\/.*jobs/u.test(path)) throw new ApiError(404, path, '');
        const got = await api(path);
        if (!path.includes('/actions/runs?')) return got;
        const { workflow_runs: runs, ...rest } = got as { workflow_runs: { id: number }[] };
        // 3 番目だけは、そのまま
        return {
          ...rest,
          workflow_runs: runs.map((run) =>
            run.id === 3 ? run : { ...run, updated_at: ago(-900) },
          ),
        };
      };
    const { data } = await open({ pulls: pulls(3) }, {}, moved);
    const allRuns = await data.runs();
    const minutes = new Map(
      allRuns.map((run) => [
        run.id,
        run.endedAt === null ? null : (run.endedAt - run.startedAt) / 60_000,
      ]),
    );
    // 最後のジョブは、回の終わりの 30 秒前に終わる
    expect([minutes.get(1), minutes.get(2), minutes.get(3)]).toEqual([5.5, null, 6]);
    expect(gaps(data.coverage(), 'runs')).toContain('古い 1 回は');
  });

  test('読んでいる間に新しい PR ができてページがずれても、抜けも重なりも無い', async () => {
    const repo = { pulls: pulls(150) };
    const { data } = await open(repo, {}, (api) => async (path) => {
      const got = await api(path);
      if (path.includes('/pulls?') && path.endsWith('page=1')) repo.pulls.push(...pulls(1));
      return got;
    });
    const allPulls = await data.pulls();
    expect(allPulls.map(({ number }) => number)).toEqual(
      Array.from({ length: 150 }, (_, i) => i + 1),
    );
  });

  test('上限で切ったら、切ったと言う', async () => {
    const { data } = await open({ pulls: pulls(150) }, { maxPulls: 120 });
    const got = await data.pulls();
    expect([got.length, got[0]?.number]).toEqual([120, 31]);
    expect(gaps(data.coverage(), 'pulls')).toContain('新しい方から 120 件だけ');
  });

  test('GitHub が途中で切ったコミットを、合計と比べて見つける', async () => {
    const { data } = await open(
      { pulls: pulls(1) },
      {},
      (api) => async (path) => (path.endsWith('/pulls/1') ? { commits: 300 } : api(path)),
    );
    await data.pulls();
    expect(gaps(data.coverage(), 'pulls')).toContain('1 本は、コミットが 250 個で切れている');
  });

  test('100 個を越えるファイルを変えたコミットも、全部のファイルを読む', async () => {
    const files = Array.from({ length: 250 }, (_, i) => ({ filename: `${i}.ts` }));
    const { data } = await open({}, {}, (api) => async (path) => {
      const page = /commits\/x\?per_page=100&page=(\d)/u.exec(path)?.[1];
      return page === undefined
        ? api(path)
        : { files: files.slice((Number(page) - 1) * 100, Number(page) * 100) };
    });
    const lists = await data.commitFiles(['x']);
    expect(lists[0]).toHaveLength(250);
  });

  test('1 本だけ読めない PR は外して続け、何本外したかを言う', async () => {
    const { data } = await open({ pulls: pulls(3) }, {}, (api) => async (path) => {
      if (path.includes('/pulls/2/files')) throw new ApiError(500, path);
      return api(path);
    });
    const allPulls = await data.pulls();
    expect(allPulls.map(({ number }) => number)).toEqual([1, 3]);
    expect(gaps(data.coverage(), 'pulls')).toContain('1 本は、読んでいる途中で落ちた');
  });

  test('GitHub が次のページを教えるときは、番号ではなく、それを辿る', async () => {
    const issue = (number: number) => ({ number, created_at: ago(number) });
    const asked: string[] = [];
    const { data } = await open({}, {}, (api) => async (path) => {
      if (!path.includes('/issues?')) return api(path);
      asked.push(path);
      const second = path.includes('after=abc%3D');
      // 1 ページ目が 100 件に届かなくても、続きがあると言われたら読む
      const rows = second ? [issue(3)] : [issue(1), issue(2)];
      const link =
        '<https://api.github.com/repositories/9/issues?per_page=100&after=abc%3D>; rel="next"';
      return readAnswer(path, {
        status: 200,
        body: JSON.stringify(rows),
        header: (name) => (name === 'link' && !second ? link : null),
      });
    });
    const issues = await data.issues();
    expect(issues.map(({ number }) => number)).toEqual([1, 2, 3]);
    expect(asked).toHaveLength(2);
    expect(asked[1]).toBe('repos/acme/web/issues?per_page=100&after=abc%3D');
  });

  test('300 ページで続きが無いと言われても、詰まっていれば、切れたと言う', async () => {
    const { data } = await open({}, { maxRows: 50_000 }, () => async (path) => {
      if (!path.includes('/issues/events')) return {};
      const page = /page=(\d+)$/u.exec(path)?.[1];
      const rows = Array.from({ length: 100 }, (_, i) => ({
        id: Number(page) * 100 + i,
        created_at: ago(1),
      }));
      return readAnswer(path, {
        status: 200,
        body: JSON.stringify(rows),
        header: (name) =>
          name === 'link' && page !== '300'
            ? `<https://x/y?per_page=100&page=${Number(page) + 1}>; rel="next"`
            : null,
      });
    });
    expect(await data.events()).toHaveLength(30_000);
    expect(gaps(data.coverage(), 'events')).toBe('新しい方から 30,000 件だけ');
  });

  test('途中のページから先を GitHub が断ったら、読めた分を残して、切れたと言う', async () => {
    const labels = Array.from({ length: 500 }, (_, i) => ({ name: `${i}` }));
    const { data } = await open({ more: { labels } }, {}, (api) => async (path) => {
      if (path.endsWith('/labels?per_page=100&page=4')) throw new ApiError(422, path);
      return api(path);
    });
    expect(await data.labels()).toHaveLength(300);
    expect(gaps(data.coverage(), 'labels')).toBe('新しい方から 300 件だけ');
  });

  test('since より前は読まず、設定で絞ったと残す', async () => {
    const { data } = await open({ pulls: pulls(30) }, { since: Date.parse(ago(10)) });
    expect(await data.pulls()).toHaveLength(9);
    expect(data.coverage()[0]?.gaps).toEqual([{ kind: 'setting', text: '2026-06-09 より後だけ' }]);
  });
});

test('上限に当たって止まっても、次は続きから読み、止まらなかったときと同じになる', async () => {
  const repo = { pulls: pulls(40) };
  const whole = await open(repo);
  const cache = await temp();
  const stopped = await open(repo, { cache }, only(60));
  await expect(stopped.data.pulls()).rejects.toBeInstanceOf(RateLimitError);
  expect(gaps(stopped.data.coverage(), 'pulls')).toContain('上限');
  const again = await open(repo, { cache });
  expect(await again.data.pulls()).toEqual(await whole.data.pulls());
  expect(again.calls.length).toBeLessThan(whole.calls.length - 30);
});
