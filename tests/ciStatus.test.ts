import { describe, expect, test } from 'bun:test';

import { ciStatus, ciWorkflows, type RunData } from '../src/index.ts';
import { statusOf } from '../src/plugins/ciStatus.ts';
import { pairsOf } from '../src/plugins/ciWorkflows.ts';
import { ago, type FakeRepo } from './fakeGitHub.ts';
import { must } from './must.ts';
import { run, stat, web } from './run.ts';

const at = (start: number, conclusion: string | null, over: Partial<RunData> = {}): RunData => ({
  id: start,
  workflow: 'CI',
  file: '.github/workflows/ci.yml',
  event: 'push',
  attempt: 1,
  sha: 'a',
  branch: 'main',
  headRepo: null,
  conclusion,
  createdAt: start,
  startedAt: start,
  endedAt: conclusion === null ? null : start + 1,
  ...over,
});

describe('いまの状態', () => {
  test('落ち続けた始まりから数え、取り消した回は間に入っていても切らない', () => {
    const got = statusOf('CI', [
      at(50, 'failure'),
      at(10, 'failure'),
      at(20, 'success'),
      at(30, 'timed_out'),
      at(40, 'cancelled'),
    ]);
    expect(got).toMatchObject({ state: 'failure', since: 31, streak: 2, passed: 21, known: true });
  });

  test('通った回が 1 つも無ければ、もっと前からかもしれない', () => {
    expect(statusOf('CI', [at(10, 'failure')])).toMatchObject({ since: 11, known: false });
  });

  test('走っている回は、終わった結果を変えない', () => {
    expect(statusOf('CI', [at(10, 'success'), at(20, null)])).toMatchObject({
      state: 'success',
      running: true,
    });
    expect(statusOf('CI', [at(20, null)])).toBeNull();
  });
});

const flow = (id: number, file: string, hours: number, conclusion: string, over: object = {}) => ({
  id,
  name: file,
  path: `.github/workflows/${file}`,
  event: 'schedule',
  head_branch: 'main',
  head_sha: `sha-${id}`,
  created_at: ago(hours),
  updated_at: ago(hours),
  conclusion,
  ...over,
});
const rowsOf = (runs: object[], files: string[], stopped: string[] = []): FakeRepo => ({
  pulls: [{ title: '✨ 足す', opened: 5, merged: 4 }],
  more: {
    'contents/.github/workflows': files.map((file) => ({ path: `.github/workflows/${file}` })),
  },
  answers: {
    'actions/runs': { workflow_runs: runs },
    'actions/workflows': {
      workflows: files.map((file, id) => ({
        id,
        path: `.github/workflows/${file}`,
        state: stopped.includes(file) ? 'disabled_inactivity' : 'active',
      })),
    },
  },
});

describe('いまの CI の節', () => {
  const read = async (repo: FakeRepo) => {
    const { report } = await run({ 'acme/web': repo }, { plugins: [ciStatus] });
    expect(report.failures).toEqual([]);
    const page = must(report.pages[0]);
    const table = page.sections[0]?.panels.find(({ type }) => type === 'table');
    return { page, rows: table?.type === 'table' ? table.rows : [] };
  };

  test('定期の回も見る。落ちているものが上で、いつの時点かを書く', async () => {
    const { page, rows } = await read(
      rowsOf(
        [flow(1, 'ci.yml', 2, 'success'), flow(2, 'night.yml', 49, 'failure')],
        ['ci.yml', 'night.yml'],
      ),
    );
    expect(rows.map(([name, now, long]) => [name, now, long])).toEqual([
      ['night.yml', '落ちている', '2日1時間以上'],
      ['ci.yml', '通っている', null],
    ]);
    expect(stat(page, 'いまの main')).toBe('落ちている');
    expect(JSON.stringify(page.sections)).toContain('2026/06/10 00:00 の時点');
    expect(page.findings.map(({ text }) => text)).toEqual([
      'main の「night.yml」が、2日1時間以上落ちたまま（続けて 1 回）',
    ]);
  });

  test('消したワークフロー、止めたワークフロー、ほかの人のブランチは、落ちているに入れない', async () => {
    const { page, rows } = await read(
      rowsOf(
        [
          flow(1, 'ci.yml', 2, 'success'),
          flow(2, 'old.yml', 3, 'failure'),
          flow(3, 'off.yml', 3, 'failure'),
          flow(4, 'ci.yml', 1, 'failure', { event: 'pull_request' }),
          flow(5, 'ci.yml', 1, 'failure', { head_repository: { full_name: 'other/web' } }),
        ],
        ['ci.yml', 'off.yml'],
        ['off.yml'],
      ),
    );
    expect(rows.map(([name, now]) => [name, now])).toEqual([
      ['ci.yml', '通っている'],
      ['off.yml', '止めてある'],
    ]);
    expect(stat(page, 'いまの main')).toBe('通っている');
    expect(page.findings).toEqual([]);
  });
});

describe('同じコードで結果が変わった組', () => {
  const one = (id: number, sha: string, conclusion: string, attempt = 1) => ({
    id,
    workflow: 'CI',
    attempt,
    sha,
    branch: 'work',
    headRepo: null,
    start: id,
    end: id + 1,
    timed: true,
    conclusion,
  });

  test('落ちてから通ったものだけを組にする', () => {
    const pairs = pairsOf([
      one(1, 'a', 'failure'),
      one(2, 'a', 'success'),
      one(3, 'b', 'success'),
      one(4, 'b', 'failure'),
      one(5, 'c', 'failure'),
      one(6, 'd', 'success', 2),
    ]);
    expect(pairs.map(({ fell, passed }) => [fell.id, fell.attempt, passed.id])).toEqual([
      [6, 1, 6],
      [1, 1, 2],
    ]);
  });

  test('節に、ジョブの名前と回数が出る', async () => {
    const { report } = await run(
      {
        'acme/web': {
          ...web,
          pulls: [
            {
              title: '✨ 足す',
              opened: 9,
              merged: 4,
              tries: [
                { commit: 0, conclusion: 'failure', step: 'テスト' },
                { commit: 0, conclusion: 'success' },
              ],
            },
          ],
        },
      },
      { plugins: [ciWorkflows] },
    );
    expect(report.failures).toEqual([]);
    const page = must(report.pages[0]);
    expect(stat(page, '同じコードで結果が変わった回')).toBe(1);
    expect(stat(page, '通った回の割合')).toBe(50);
    expect(page.sections[0]?.panels.at(-1)).toMatchObject({ rows: [['CI / 試験', 1]] });
  });
});
