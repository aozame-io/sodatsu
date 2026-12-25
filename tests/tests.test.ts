import { afterAll, describe, expect, test } from 'bun:test';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32, deflateRawSync } from 'node:zlib';

import { readReports } from '../src/data/reports.ts';
import { timeOf } from '../src/data/results.ts';
import { unzip } from '../src/data/zip.ts';
import { ApiError } from '../src/github/client.ts';
import { build, tests as plugin, type Page } from '../src/index.ts';
import { ago, fakeGitHub, type FakeRepo, NOW } from './fakeGitHub.ts';
import { must } from './must.ts';

const made: string[] = [];
afterAll(() => Promise.all(made.map((dir) => rm(dir, { recursive: true }))));
const temp = async (): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), 'sodatsu-tests-'));
  made.push(dir);
  return dir;
};

/** 成果物と同じ形の zip。GitHub のものは、大きさを中身の後ろに書くので、前の見出しでは 0 にする */
function zip(files: Record<string, string>): Uint8Array {
  const [bodies, index]: [Buffer[], Buffer[]] = [[], []];
  let at = 0;
  Object.entries(files).forEach(([name, text]) => {
    const [label, plain] = [Buffer.from(name), Buffer.from(text)];
    const packed = deflateRawSync(plain);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04_03_4b_50, 0);
    local.writeUInt16LE(8, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(label.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02_01_4b_50, 0);
    entry.writeUInt16LE(8, 10);
    entry.writeUInt32LE(crc32(plain), 16);
    entry.writeUInt32LE(packed.length, 20);
    entry.writeUInt32LE(plain.length, 24);
    entry.writeUInt16LE(label.length, 28);
    entry.writeUInt32LE(at, 42);
    index.push(entry, label);
    bodies.push(local, label, packed);
    at += local.length + label.length + packed.length;
  });
  const entries = Buffer.concat(index);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06_05_4b_50, 0);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(entries.length, 12);
  end.writeUInt32LE(at, 16);
  return Buffer.concat([...bodies, entries, end]);
}

const read = (...texts: string[]) =>
  readReports(texts.map((text, i) => ({ name: `${i}.xml`, text })));

describe('ファイルを読む', () => {
  test('JUnit の結果と、記号の戻し方。CDATA と注釈の中のタグは数えない', () => {
    const { tests } = read(`<?xml version="1.0"?>
      <testsuites><testsuite name="a" time="9">
        <testcase classname="a.test.ts" name="1 &lt; 2 &amp;&amp; &#x3042;" time="1,000.5" />
        <!-- <testcase name="消した" /> -->
        <testcase classname="a.test.ts" name="落ちる > 中"><failure message="a > b"><![CDATA[<testcase name="にせ"/>]]></failure></testcase>
        <testcase name='飛ばす' file="b.ts" time=""><skipped/></testcase>
        <testcase classname="外" file="c.ts" name="揺れる" time="0"><flakyFailure>x</flakyFailure><system-out>y</system-out></testcase>
        <testcase file="/home/x/d.ts" name="だめ"><rerunFailure/><error/></testcase>
      </testsuite></testsuites>`);
    expect(tests).toEqual([
      { suite: 'a.test.ts', name: '1 < 2 && あ', status: 'passed', seconds: 1000.5 },
      { suite: 'a.test.ts', name: '落ちる > 中', status: 'failed', seconds: null },
      { suite: 'b.ts', name: '飛ばす', status: 'skipped', seconds: null },
      { suite: 'c.ts › 外', name: '揺れる', status: 'flaky', seconds: 0 },
      { suite: '', name: 'だめ', status: 'failed', seconds: null },
    ]);
  });

  test('テストが 1 つも無い回と、テスト結果の無い回は別', () => {
    expect(read('<testsuites/>').tests).toEqual([]);
    expect(read('<html></html>', 'ただの文').tests).toBeNull();
  });

  test('LCOV は、分けて走らせたものを行ごとに合わせる', () => {
    const one = 'TN:\nSF:a.ts\nDA:1,1\nDA:2,0\nBRDA:1,0,0,1\nBRDA:1,0,1,-\nend_of_record\n';
    const two =
      'SF:a.ts\r\nDA:1,0\r\nDA:2,3\r\nBRDA:1,0,1,0\r\nend_of_record\r\nSF:b.ts\r\nDA:1,0\r\nend_of_record\r\n';
    expect(read(one, two).coverage).toEqual({
      lines: { covered: 2, total: 3 },
      branches: { covered: 1, total: 2 },
    });
  });

  test('Cobertura は、メソッドの中の行を 2 回数えない', () => {
    const { coverage } =
      read(`<coverage line-rate="0.5"><packages><package><classes><class filename="a.py">
      <methods><method name="f"><lines><line number="1" hits="1"/></lines></method></methods>
      <lines><line number="1" hits="1" branch="true" condition-coverage="50% (1/2)"/><line number="2" hits="0"/></lines>
    </class></classes></package></packages></coverage>`);
    expect(coverage).toEqual({
      lines: { covered: 1, total: 2 },
      branches: { covered: 1, total: 2 },
    });
  });

  test('Istanbul の合計。同じ結果の LCOV があれば、そちらだけを使う', () => {
    const summary = {
      name: 'coverage-summary.json',
      text: JSON.stringify({ total: { lines: { total: 10, covered: 9 } } }),
    };
    expect(readReports([summary]).coverage).toEqual({
      lines: { covered: 9, total: 10 },
      branches: null,
    });
    const lcov = { name: 'lcov.info', text: 'SF:a\nDA:1,1\nend_of_record' };
    expect(readReports([summary, lcov]).coverage?.lines).toEqual({ covered: 1, total: 1 });
    expect(readReports([{ name: 'a.json', text: '{' }])).toEqual({ tests: null, coverage: null });
  });

  test('Istanbul の細かいほうは、文の始まる行で数え、分けたものを合わせる', () => {
    const file = (s: number[], b: number[]) => ({
      name: 'coverage-final.json',
      text: JSON.stringify({
        '/a.ts': {
          statementMap: Object.fromEntries([1, 1, 2, 3].map((line, i) => [i, { start: { line } }])),
          s: Object.fromEntries(s.entries()),
          b: { 0: b },
        },
      }),
    });
    expect(readReports([file([0, 1, 0, 0], [1, 0]), file([0, 0, 2, 0], [1, 0])]).coverage).toEqual({
      lines: { covered: 2, total: 3 },
      branches: { covered: 1, total: 2 },
    });
  });

  test('zip は、要るファイルだけを広げる。壊れていれば落ちる', async () => {
    const bytes = zip({ 'a/junit.xml': 'あ'.repeat(1000), 'video.webm': 'x' });
    expect(await unzip(bytes, (name) => name.endsWith('.xml'))).toEqual([
      { name: 'a/junit.xml', text: 'あ'.repeat(1000) },
    ]);
    await expect(unzip(bytes.slice(0, 40), () => true)).rejects.toThrow('zip ではない');
  });

  test('フォルダの名前の時刻', () => {
    const at = Date.parse('2026-06-09T10:30:00Z');
    expect(
      ['2026-06-09T10-30-00Z', '2026-06-09T10:30Z', '2026-06-09T19-30-00+0900'].map(timeOf),
    ).toEqual([at, at, at]);
    expect(timeOf('2026-06-09')).toBe(Date.parse('2026-06-09T00:00:00Z'));
    expect(['abcdef1', '2026-13-01', 'latest'].map(timeOf)).toEqual([null, null, null]);
  });
});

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
