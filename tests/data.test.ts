import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { build } from '../src/build.ts';
import { exportData, HEAVY, type Manifest } from '../src/data/export.ts';
import { type DataOptions, openData } from '../src/data/read.ts';
import { type Api, ApiError, RateLimitError, readAnswer, retrying } from '../src/github/client.ts';
import { ago, fakeGitHub, type FakePull, type FakeRepo, NOW } from './fakeGitHub.ts';

const made: string[] = [];
afterAll(() => Promise.all(made.map((dir) => rm(dir, { recursive: true }))));
async function temp(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'sodatsu-data-'));
  made.push(dir);
  return dir;
}
const pulls = (count: number, over: Partial<FakePull> = {}): FakePull[] =>
  Array.from({ length: count }, (_, i) => ({
    title: `✨ ${i}`,
    opened: count - i + 1,
    merged: count - i,
    ...over,
  }));

async function open(
  repo: FakeRepo,
  over: Partial<DataOptions> = {},
  wrap: (api: Api) => Api = (api) => api,
) {
  const { api, calls } = fakeGitHub({ 'acme/web': repo });
  const options = { repo: 'acme/web', since: null, maxPulls: 5000, cache: await temp(), ...over };
  return { data: await openData(wrap(api), options), calls };
}
/** 決めた回数だけ答えたら、上限に当たる */
const only =
  (count: number) =>
  (api: Api): Api => {
    let left = count;
    return async (path) => {
      left -= 1;
      if (left < 0) throw new RateLimitError(403, path, NOW);
      return api(path);
    };
  };
const gaps = (rows: { data: string; gaps: { text: string }[] }[], data: string): string =>
  rows
    .find((row) => row.data === data)
    ?.gaps.map(({ text }) => text)
    .join('\n') ?? '';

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

describe('チームで使うもの', () => {
  const person = (login: string) => ({ login, type: 'User' });
  const more = {
    milestones: [
      {
        number: 3,
        title: 'v1',
        state: 'open',
        open_issues: 1,
        closed_issues: 2,
        created_at: ago(50),
        due_on: ago(-50),
      },
    ],
    'issues/events': [
      {
        id: 2,
        event: 'ready_for_review',
        issue: { number: 1 },
        actor: person('aki'),
        created_at: ago(4),
      },
      {
        id: 1,
        event: 'labeled',
        issue: { number: 1 },
        actor: person('aki'),
        label: { name: 'bug' },
        created_at: ago(5),
      },
    ],
    'pulls/1/reviews': [
      { id: 9, state: 'APPROVED', user: person('ben'), commit_id: 'x', submitted_at: ago(3) },
      { id: 10, state: 'PENDING', user: person('ben') },
    ],
    'pulls/comments': [
      { id: 7, user: person('ben'), created_at: ago(3), pull_request_url: 'https://x/pulls/1' },
    ],
    'issues/comments': [
      { id: 7, user: person('aki'), created_at: ago(2), issue_url: 'https://x/issues/1' },
    ],
    deployments: [
      {
        id: 5,
        environment: 'production',
        sha: 'x',
        ref: 'main',
        creator: person('aki'),
        created_at: ago(2),
      },
    ],
    'deployments/5/statuses': [
      { id: 2, state: 'inactive', created_at: ago(1) },
      { id: 1, state: 'success', created_at: ago(1.9) },
    ],
  };

  test('レビュー、出来事、マイルストーン、コメント、デプロイ', async () => {
    const { data } = await open({ pulls: pulls(1), more });
    expect(await data.reviews()).toMatchObject([
      { number: 1, author: { login: 'ben' }, state: 'APPROVED' },
    ]);
    const events = await data.events();
    expect(events.map(({ event, label }) => [event, label])).toEqual([
      ['ready_for_review', null],
      ['labeled', 'bug'],
    ]);
    expect(await data.milestones()).toMatchObject([
      { title: 'v1', dueAt: Date.parse(ago(-50)), closedAt: null },
    ]);
    const comments = await data.comments();
    expect(comments.map(({ kind, number }) => [kind, number])).toEqual([
      ['conversation', 1],
      ['review', 1],
    ]);
    // 次のデプロイに替わった印（inactive）は、結果ではない
    expect(await data.deployments()).toMatchObject([
      { result: 'success', finishedAt: Date.parse(ago(1.9)) },
    ]);
  });

  test('AI の記録は、コミットのものを、どのコミットのものか付きで読む', async () => {
    const message = '足す\n\nAI-Work: tool=codex; active=90s';
    const { data } = await open({ pulls: pulls(1, { message, body: 'AI-Work: tool=cursor' }) });
    const allPulls = await data.pulls();
    expect(allPulls[0]?.aiWork).toEqual([
      { tool: 'codex', model: null, seconds: 90, sha: 'web-head-1' },
    ]);
  });
});

describe('書き出し', () => {
  const read = async (dir: string, name: string) => readFile(join(dir, 'acme--web', name), 'utf8');
  const rows = async (dir: string, name: string) => {
    const allGot = await read(dir, name);
    return allGot
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as Record<string, unknown>);
  };

  test('種類ごとの JSON Lines。時刻は ISO 8601、CI には PR の番号が付く', async () => {
    const out = await temp();
    const { data } = await open({ pulls: pulls(2, { main: 'success' }) });
    const { manifest } = await exportData(data, out, { skip: HEAVY, now: NOW });
    expect(await rows(out, 'pulls.jsonl')).toMatchObject([
      { number: 1, createdAt: ago(3) },
      { number: 2 },
    ]);
    const runs = await rows(out, 'runs.jsonl');
    expect(runs.map(({ event, pull }) => [event, pull])).toEqual([
      ['pull_request', 1],
      ['push', null],
      ['pull_request', 2],
      ['push', null],
    ]);
    expect(runs.map(({ pullBy }) => pullBy)).toEqual(['sha', null, 'sha', null]);
    expect(manifest).toMatchObject({ complete: true, skipped: ['jobs', 'commitFiles'] });
    // 読んだうえで無かったものは、空のファイルになる
    expect(await read(out, 'issues.jsonl')).toBe('');
    expect(manifest.data.issues).toEqual({ rows: 0, gaps: [] });
  });

  test('長い日本語の行が何千あっても、全部の行がそのまま読める', async () => {
    const out = await temp();
    const labels = Array.from({ length: 3000 }, (_, i) => ({
      name: `${i}`,
      description: 'あい'.repeat(i % 900),
    }));
    const { data } = await open({ pulls: pulls(1), more: { labels } });
    await exportData(data, out, { skip: HEAVY });
    expect(await rows(out, 'labels.jsonl')).toEqual(labels);
  });

  test('頼めば、ジョブも書く', async () => {
    const out = await temp();
    const { data } = await open({ pulls: pulls(1) });
    await exportData(data, out);
    const allRows = await rows(out, 'jobs.jsonl');
    expect(allRows[0]).toMatchObject({
      run: 1,
      attempt: 1,
      name: '用意',
      start: ago(2),
    });
  });

  test('読めなかったものは、前のファイルも消して、訳を残す。ほかは書く', async () => {
    const out = await temp();
    const opened = await open({ pulls: pulls(1) });
    await exportData(opened.data, out, { skip: HEAVY });
    const denied = await open({ pulls: pulls(1) }, {}, (api) => async (path) => {
      if (path.includes('/labels')) throw new ApiError(403, path);
      return api(path);
    });
    await exportData(denied.data, out, { skip: HEAVY });
    const files = await readdir(join(out, 'acme--web'));
    expect(files).not.toContain('labels.jsonl');
    expect(files).toContain('releases.jsonl');
    const manifest = JSON.parse(await read(out, 'manifest.json')) as Manifest;
    expect(manifest.complete).toBe(false);
    expect(manifest.data.labels).toMatchObject({ rows: null, gaps: [{ kind: 'failed' }] });
  });

  test('上限に当たったら、そこから先は読んでいないと書く', async () => {
    const out = await temp();
    const { data } = await open({ pulls: pulls(1) }, {}, only(6));
    const { manifest, limited } = await exportData(data, out, { skip: HEAVY });
    expect(limited).toBeInstanceOf(RateLimitError);
    expect(manifest.data.pulls?.rows).toBe(1);
    expect(manifest.data.releases).toMatchObject({ rows: null, gaps: [{ kind: 'failed' }] });
  });
});

describe('レポート', () => {
  const report = async (wrap: (api: Api) => Api, config = {}) => {
    const { api } = fakeGitHub({ 'acme/web': { pulls: pulls(12) } });
    return build(
      { repos: ['acme/web'], ...config },
      { api: wrap(api), now: NOW, cache: await temp() },
    );
  };

  test('欠けた訳を、読むときの注意に出す。設定で絞ったものは出さない', async () => {
    const denied = await report((api) => async (path) => {
      if (path.includes('/actions/')) throw new ApiError(403, path);
      return api(path);
    });
    expect(denied.pages[0]?.notes.join(',')).toContain('CI の実行: 読めなかった（HTTP 403）');
    const narrowed = await report((api) => api, { since: '2026-06-09' });
    expect(narrowed.pages[0]?.notes).toEqual([]);
  });

  test('回数の上限に当たったら、欠けだらけのレポートを作らずに止まり、戻る時刻を伝える', async () => {
    await Promise.all(
      [0, 10, 45].map((count) =>
        expect(report(only(count))).rejects.toThrow('2026-06-10T00:00:00+00:00 に戻る'),
      ),
    );
  });
});
