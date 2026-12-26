import { describe, expect, test } from 'bun:test';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { ApiError } from '../src/github/client.ts';
import { build, tests as plugin, type Page } from '../src/index.ts';
import { ago, fakeGitHub, type FakeRepo, NOW } from './fakeGitHub.ts';
import { must } from './must.ts';
import { temp } from './temp.ts';
import { zip } from './zip.ts';

describe('レポート', () => {
  const junit = (cases: Record<string, 'ok' | 'ng' | 'skip'>): string =>
    `<testsuites>${Object.entries(cases)
      .map(
        ([name, is]) =>
          `<testcase name="${name}" time="${name.length}">${{ ok: '', ng: '<failure/>', skip: '<skipped/>' }[is]}</testcase>`,
      )
      .join('')}</testsuites>`;
  const lcov = (covered: number): string =>
    `SF:a\n${Array.from({ length: 100 }, (_, i) => `DA:${i},${i < covered ? 1 : 0}`).join('\n')}\nend_of_record`;
  type Stored = {
    files?: Record<string, string>;
    hours: number;
    run: number;
    name?: string;
    branch?: string;
    fork?: boolean;
    more?: object;
  };
  const setUp = (stored: Stored[]) => {
    const repo: FakeRepo = {
      pulls: [{ title: '✨ 足す', opened: 6, merged: 5 }],
      more: {},
    };
    const rows = stored.map(
      ({ hours, run, name = 'results', branch = 'main', fork = false, more }, i) => ({
        id: i + 1,
        name,
        size_in_bytes: 1000,
        expired: false,
        created_at: ago(hours),
        workflow_run: {
          id: run,
          head_sha: `s${run}`,
          head_branch: branch,
          repository_id: 1,
          head_repository_id: fork ? 2 : 1,
        },
        ...more,
      }),
    );
    const fake = fakeGitHub({ 'acme/web': repo });
    const downloads: string[] = [];
    return {
      downloads,
      api: async (path: string) =>
        path.includes('actions/artifacts')
          ? { total_count: rows.length, artifacts: rows }
          : fake.api(path),
      download: async (path: string) => {
        downloads.push(path);
        const files = stored[Number(/(\d+)\/zip$/u.exec(path)?.[1]) - 1]?.files;
        if (files === undefined) throw new ApiError(410, path);
        return zip(files);
      },
    };
  };
  const report = async (
    from: ReturnType<typeof setUp>,
    results: object | undefined,
    cache?: string,
  ): Promise<Page> => {
    const built = await build(
      {
        repos: [{ repo: 'acme/web', ...(results === undefined ? {} : { results }) }],
        plugins: [plugin],
        bucket: 'day',
      },
      { api: from.api, download: from.download, now: NOW, cache: cache ?? (await temp()) },
    );
    expect(built.failures).toEqual([]);
    return must(built.pages[0]);
  };
  const stat = (page: Page, label: string) =>
    page.sections[0]?.panels.find((p) => p.type === 'stat' && p.label === label);
  const table = (page: Page, title: string) => {
    const found = page.sections[0]?.panels.find(
      (p) => p.type === 'table' && p.title.startsWith(title),
    );
    return found?.type === 'table' ? found.rows : [];
  };

  test('既定ブランチの推移と、前の期間との差。フォークの main は混ぜない', async () => {
    const page = await report(
      setUp([
        { hours: 200, run: 1, files: { 'junit.xml': junit({ い: 'ok' }), 'lcov.info': lcov(80) } },
        {
          hours: 20,
          run: 2,
          files: { 'junit.xml': junit({ い: 'ok', ろは: 'skip' }), 'lcov.info': lcov(77) },
        },
        { hours: 10, run: 3, fork: true, files: { 'lcov.info': lcov(1) } },
        { hours: 5, run: 4, branch: 'work', files: { 'lcov.info': lcov(2) } },
      ]),
      { artifacts: 'results' },
    );
    expect(stat(page, 'カバレッジ（行）')).toMatchObject({ value: 77, compare: { prev: 80 } });
    expect(stat(page, 'テストの数')).toMatchObject({ value: 2, compare: { prev: 1 } });
    expect(stat(page, 'テストの時間の合計')).toMatchObject({ value: 3 });
    expect(page.findings.map(({ text, tone }) => [tone, text])).toEqual([
      ['bad', 'カバレッジ（行）が、80%から77%に下がった（直近7日 1 回、その前 1 回）。'],
    ]);
  });

  test('同じコミットで通って落ちたものだけを、不安定とする', async () => {
    const page = await report(
      setUp([
        {
          hours: 9,
          run: 1,
          branch: 'work',
          files: { 'a.xml': junit({ 揺れる: 'ng', 壊れた: 'ng' }) },
        },
        {
          hours: 8,
          run: 1,
          branch: 'work',
          files: { 'a.xml': junit({ 揺れる: 'ok', 壊れた: 'ng' }) },
        },
        // 環境の違うものは、同じコミットでも比べない
        {
          hours: 8,
          run: 1,
          branch: 'work',
          name: 'results-windows',
          files: { 'a.xml': junit({ 壊れた: 'ok' }) },
        },
        { hours: 7, run: 2, files: { 'a.xml': junit({ 揺れる: 'ok', 壊れた: 'ok' }) } },
      ]),
      { artifacts: /^results/u },
    );
    expect(table(page, '不安定なテスト')).toEqual([['揺れる', 1, 3]]);
  });

  test('分けた成果物は 1 回にまとめ、環境だけ違う同じテストは 1 つと数える', async () => {
    const page = await report(
      setUp([
        { hours: 9, run: 1, name: 'results-1', files: { 'a.xml': junit({ い: 'ok', ろ: 'ok' }) } },
        { hours: 9, run: 1, name: 'results-2', files: { 'a.xml': junit({ い: 'ok', は: 'ok' }) } },
      ]),
      { artifacts: /^results/u },
    );
    expect(stat(page, 'テストの数')).toMatchObject({ value: 3 });
    expect(stat(page, 'テストの時間の合計')).toMatchObject({ value: 4 });
  });

  test('見出しは、通った行がいちばん多い成果物。一部だけ走らせたものは、表に並べる', async () => {
    const part = `${lcov(10)}\nSF:b\n${Array.from({ length: 50 }, (_, i) => `DA:${i},0`).join('\n')}\nend_of_record`;
    const page = await report(
      setUp([
        { hours: 9, run: 1, name: 'results-edge', files: { 'lcov.info': part } },
        { hours: 9, run: 1, name: 'results', files: { 'lcov.info': lcov(90) } },
      ]),
      { artifacts: /^results/u },
    );
    expect(stat(page, 'カバレッジ（行）')).toMatchObject({ value: 90 });
    expect(table(page, '成果物ごと')).toEqual([
      ['results', 90, 100, null],
      ['results-edge', 6.7, 150, null],
    ]);
  });

  test('消えた成果物も、前に読んでいれば使う。読めなかったものは、数を伝える', async () => {
    const cache = await temp();
    const good = { hours: 9, run: 1, files: { 'a.xml': junit({ い: 'ok' }) } };
    await report(setUp([good]), { artifacts: 'results' }, cache);
    const from = setUp([
      { ...good, more: { expired: true } },
      { hours: 8, run: 2, more: { expired: true } },
      { hours: 7, run: 3, more: { size_in_bytes: 1e9 } },
      { hours: 6, run: 4, files: { 'a.txt': '' } },
    ]);
    const page = await report(from, { artifacts: 'results' }, cache);
    expect(stat(page, 'テストの数')).toMatchObject({ value: 1 });
    expect(from.downloads).toHaveLength(1);
    const notes = page.notes.join('\n');
    expect(notes).toContain('1 個は、保存の期限');
    expect(notes).toContain('1 個は、50 MB');
    expect(notes).toContain('1 個には、読める形');
  });

  test('手元のフォルダ', async () => {
    const root = await temp();
    await mkdir(join(root, '2026-06-09T00-00-00Z', 'deep'), { recursive: true });
    await writeFile(join(root, '2026-06-09T00-00-00Z', 'deep', 'lcov.info'), lcov(50));
    await mkdir(join(root, 'latest'));
    const page = await report(setUp([]), { folder: root });
    expect(stat(page, 'カバレッジ（行）')).toMatchObject({ value: 50 });
    expect(page.notes.join('\n')).toContain('フォルダ 1 個は、名前が');
  });

  test('設定に書いていなければ、読みに行かず、節も出ない', async () => {
    const page = await report(setUp([{ hours: 9, run: 1, files: {} }]), undefined);
    expect(page.sections.flatMap(({ panels }) => panels)).toEqual([]);
  });
});
