import { describe, expect, test } from 'bun:test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { redMinutes } from '../src/client/hours.ts';
import { build, type Config, standard, write } from '../src/index.ts';
import { HOUR } from '../src/time.ts';
import { mergeRows, rowsIn } from '../src/view/merge.ts';
import { metricOf } from '../src/view/metrics.ts';
import { readView } from '../src/view/view.ts';
import { ago, fakeGitHub, NOW as FAKE_NOW } from './fakeGitHub.ts';
import { NOW, rowsOf, pull, choices } from './rows.ts';
import { temp } from './temp.ts';

describe('まとめのページ', () => {
  const run = (hoursAgo: number, id: number | null, ok = true, repo = 'acme/web') => ({
    repo,
    start: NOW - hoursAgo * HOUR,
    minutes: 5,
    ok,
    once: true,
    pull: id,
  });
  // どちらのリポジトリにも、1 番の PR がある
  const web = rowsOf({
    pulls: [pull(1, 1, { wait: 10 }), pull(7, 2, { wait: 20 })],
    pullRuns: [run(1, 1)],
    mainRuns: [run(1, 1, false)],
  });
  const api = rowsOf({
    repo: 'acme/api',
    branch: 'master',
    pulls: [pull(1, 3, { repo: 'acme/api', wait: 90, title: 'API' })],
    pullRuns: [run(3, 1, true, 'acme/api')],
    mainRuns: [run(3, 1, true, 'acme/api'), run(4, null, true, 'acme/api')],
    direct: [{ repo: 'acme/api', sha: 'd', title: '直す', at: NOW - 4 * HOUR, broke: null }],
  });

  test('番号が重なっても、CI の回を別のリポジトリの PR に付けない', () => {
    const all = mergeRows([web, api]);
    expect(new Set(all.pulls.map(({ id }) => id)).size).toBe(3);
    const titleOfRun = all.pullRuns.map(
      ({ pull: id }) => all.pulls.find((pr) => pr.id === id)?.repo,
    );
    expect(titleOfRun).toEqual(['acme/web', 'acme/api']);
    const failed = metricOf('mainFail').pulls(all, [NOW - 24 * HOUR, NOW]);
    expect(failed.map(({ pull: { repo, number } }) => [repo, number])).toEqual([['acme/web', 1]]);
    expect(all.branch).toBe('既定ブランチ');
  });

  test('全体の中央値は、元の PR から数え直す', () => {
    const all = mergeRows([web, api]);
    expect(metricOf('wait').of(all, [NOW - 24 * HOUR, NOW])).toEqual({ value: 20, count: 3 });
  });

  test('1 つのリポジトリだけを取り出すと、ほかのものは残らない', () => {
    const { pulls, pullRuns, direct } = rowsIn(mergeRows([web, api]), 'acme/web');
    expect(pulls.map(({ number }) => number)).toEqual([1, 7]);
    expect([pullRuns.length, direct.length]).toEqual([1, 0]);
  });

  test('同時に赤くても、赤い時間を二重に数えない', () => {
    const at = (minute: number): number => NOW + minute * 60_000;
    expect(
      redMinutes([
        { from: at(20), to: at(50) },
        { from: at(0), to: at(30) },
        { from: at(5), to: at(10) },
      ]),
    ).toBe(50);
  });

  test('最初のパネルは、リポジトリを比べる形になる。リポジトリのページでは選べない', () => {
    const many = { ...choices, many: true };
    expect(readView({}, many).panels.map(({ id }) => id)).toEqual([
      'changes',
      'firstPass:repos',
      'ciTime:repos',
      'wait:repos',
      'merged:repos',
    ]);
    expect(() => readView({ panels: ['wait:repos'] }, choices)).toThrow(
      'まとめのページ（設定の overview）',
    );
  });

  const make = async (config: Partial<Config>) => {
    const pulls = [{ title: 'ひみつの題名', opened: 6, merged: 5 }];
    const commits = [
      {
        sha: 'c1',
        parents: [{ sha: 'c0' }],
        commit: { message: 'ひみつの直し', author: { date: ago(2) }, committer: { date: ago(2) } },
      },
      {
        sha: 'c0',
        parents: [],
        commit: { message: '始め', author: { date: ago(9) }, committer: { date: ago(9) } },
      },
    ];
    const { api: read } = fakeGitHub({
      'acme/web': { pulls, more: { commits } },
      'acme/api': { pulls },
    });
    const dir = await temp();
    const report = await build(
      { repos: ['acme/web', 'acme/api'], plugins: standard({ without: ['direct'] }), ...config },
      { api: read, now: FAKE_NOW, cache: join(dir, 'cache') },
    );
    expect(report.failures).toEqual([]);
    await write(report, join(dir, 'out'));
    return { report, html: await readFile(join(dir, 'out', 'index.html'), 'utf8') };
  };

  test('内側では、PR と直接入れた変更を合わせて渡し、リポジトリごとの数字も付ける', async () => {
    const { report, html } = await make({
      audience: 'internal',
      view: { hours: 12, panels: ['wait'] },
      overview: { goals: { wait: 5 } },
    });
    const made = report.overview?.screen;
    expect(made?.rows?.pulls.map(({ repo }) => repo)).toEqual(['acme/web', 'acme/api']);
    expect(made?.rows?.direct.map(({ title }) => title)).toEqual(['ひみつの直し']);
    expect(made?.members.map(({ repo, rows }) => [repo, rows])).toEqual([
      ['acme/web', null],
      ['acme/api', null],
    ]);
    // panels は引き継がず、ほかは view から引き継ぐ
    expect(made?.view).toMatchObject({ hours: 12, goals: { wait: 5 } });
    expect(made?.view.panels[0]?.id).toBe('changes');
    expect(html).toContain('acme--api.html');
  });

  test('公開では、題名をファイルに入れない', async () => {
    const { report, html } = await make({});
    expect(report.overview?.screen?.rows).toBeNull();
    expect(html).toContain('id="app"');
    expect(html).not.toContain('ひみつ');
  });

  test('まとめだけを、並べただけの 1 枚にできる', async () => {
    const { report } = await make({ overview: { pages: ['report'] } });
    expect(report.overview?.screen).toBeNull();
    expect(report.pages[0]?.screen).not.toBeNull();
    await expect(make({ overview: { pages: [] } })).rejects.toThrow('設定の overview が読めない');
  });
});
