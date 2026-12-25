import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { h } from 'preact';

import {
  build,
  type Config,
  definePlugin,
  median,
  type Page,
  type Panel,
  standard,
  write,
} from '../src/index.ts';
import { ago, fakeGitHub, type FakePull, type FakeRepo, NOW } from './fakeGitHub.ts';

const made: string[] = [];
async function temp(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'sodatsu-'));
  made.push(dir);
  return dir;
}
afterAll(() => Promise.all(made.map((dir) => rm(dir, { recursive: true }))));

async function run(repos: Record<string, FakeRepo>, config: Partial<Config> = {}, cache?: string) {
  const github = fakeGitHub(repos);
  const report = await build(
    { repos: Object.keys(repos), ...config },
    { api: github.api, now: NOW, cache: cache ?? (await temp()) },
  );
  return { report, calls: github.calls };
}
const stat = (page: Page | undefined, label: string) => {
  const panels = (page?.sections ?? []).flatMap((section) => [...section.panels]);
  const found = panels.find((p) => p.type === 'stat' && p.label === label);
  return (found as Extract<Panel, { type: 'stat' }> | undefined)?.value;
};
const contents = async (dir: string): Promise<string> => {
  const files = await readdir(dir);
  const texts = await Promise.all(files.map((name) => readFile(join(dir, name), 'utf8')));
  return texts.join('\n');
};

const pulls: FakePull[] = [
  { title: '✨ 足す', opened: 40, merged: 38, main: 'success', body: 'Closes #100' },
  { title: '🐛 直す', opened: 30, merged: 29, ci: ['failure', 'success'], main: 'success' },
  { title: '✨ 秘密の題名', opened: 20, merged: 14, main: 'failure' },
  { title: '📝 書く', opened: 2 },
];
const web: FakeRepo = { pulls, releases: [13], issues: [{ number: 100, created: 41 }] };

const waits = definePlugin({
  name: 'waits',
  async collect({ repo }) {
    const allPulls = await repo.pulls();
    return allPulls.flatMap((pr) =>
      pr.merged === null ? [] : [(pr.merged - pr.created) / 3_600_000],
    );
  },
  panels: (hours) => [
    { type: 'stat', label: '自作の待ち', value: median(hours), unit: '時間' },
    { type: 'html', title: '自作の部品', node: h('em', null, '<b>そのまま') },
  ],
  overview: (all) => [
    {
      type: 'table',
      title: '自作のまとめ',
      head: ['リポジトリ', 'PR'],
      rows: all.map(({ repo, data }) => [repo, data.length]),
    },
  ],
});

describe('標準の指標', () => {
  test('1 つのリポジトリなら、そのページだけができる', async () => {
    const { report } = await run({ 'acme/web': web });
    const page = report.pages[0];
    expect(report.overview).toBeNull();
    expect(report.failures).toEqual([]);
    expect(stat(page, 'マージした PR')).toBe(3);
    // 1 本目だけが、PR の CI も入れた後の main も落としていない
    expect(stat(page, '一発で通った PR')).toBe(33.3);
    // 41 時間前の Issue を閉じる PR が、38 時間前に入った
    expect(stat(page, '頼んでから最初のマージまで')).toBe(3);
    expect(stat(page, 'main の CI が落ちた割合')).toBe(33.3);
  });

  test('始めて 1 日に満たないリポジトリでは、1 日あたりに引き延ばさない', async () => {
    const hint = async (opened: number) => {
      const { report } = await run({
        'acme/new': { pulls: [{ title: '✨ 足す', opened, merged: 1 }] },
      });
      return JSON.stringify(report.pages[0]?.sections[0]?.panels[0]);
    };
    expect(await hint(3)).not.toContain('1 日あたり');
    expect(await hint(49)).toContain('1 日あたり 0.5 本');
  });

  test('PR が 1 本も無くても作れる', async () => {
    const { report } = await run({ 'acme/empty': {} });
    expect(report.failures).toEqual([]);
    expect(stat(report.pages[0], 'マージした PR')).toBe(0);
    await write(report, await temp());
  });

  test('閉じた PR は控えから読み、開いている PR だけを読み直す', async () => {
    const cache = await temp();
    const first = await run({ 'acme/web': web }, {}, cache);
    const second = await run({ 'acme/web': web }, {}, cache);
    const details = (calls: string[]) => calls.filter((c) => /pulls\/\d+\/files/u.test(c)).length;
    expect(details(first.calls)).toBe(4);
    expect(details(second.calls)).toBe(1);
    expect(second.report.pages).toEqual(first.report.pages);
  });

  test('CI の時間は、一度で通った回だけで測る。ジョブは控えから読む', async () => {
    const many = (from: number, minutes: number): FakePull[] =>
      Array.from({ length: 12 }, (_, i) => ({
        title: '✨ 足す',
        opened: from + i,
        merged: from + i - 0.5,
        minutes,
      }));
    const slow: FakePull = { title: '✨ 落ちた', opened: 3, merged: 2, minutes: 600 };
    const repo: FakeRepo = {
      pulls: [
        ...many(26, 6),
        ...many(2, 9),
        { ...slow, ci: ['failure'] },
        { ...slow, rerun: true },
      ],
    };
    const cache = await temp();
    // 落ちた回のジョブを読む分は、ciFalls.test.ts で見る
    const only = { plugins: standard({ without: ['ci-falls'] }) };
    const first = await run({ 'acme/web': repo }, only, cache);
    const page = first.report.pages[0];
    expect(stat(page, 'PR の CI にかかる時間')).toBe(9);
    // 空きを待つ 30 秒と、最後の 30 秒
    expect(stat(page, 'うち、何も動いていない時間')).toBe(60);
    expect(stat(page, 'ジョブを全部足した時間')).toBe(8);
    const table = page?.sections
      .find(({ plugin }) => plugin === 'ci-time')
      ?.panels.find(({ type }) => type === 'table');
    expect(table).toMatchObject({
      rows: [
        ['CI / 試験', 7, 7, 30, 100, 12],
        ['CI / 用意', 1, 1, 0, 0, 12],
      ],
    });
    const texts = page?.findings.map(({ text }) => text).join('\n');
    expect(texts).toContain('PR の CI にかかる時間が、6分から9分に上がった');
    expect(texts).toContain('ジョブ「CI / 試験」の実行時間が、4分から7分に上がった');

    const jobs = (calls: string[]) => calls.filter((c) => c.includes('/jobs')).length;
    // 6 時間を越える 2 回は、終わりの時刻を確かめるために読む
    expect(jobs(first.calls)).toBe(24 + 2);
    const ran = await run({ 'acme/web': repo }, only, cache);
    expect(jobs(ran.calls)).toBe(0);
  });

  test('without で外せる', async () => {
    const { report } = await run(
      { 'acme/web': web },
      { plugins: standard({ without: ['people'] }) },
    );
    expect(report.pages[0]?.sections.map((s) => s.plugin)).not.toContain('people');
  });
});

describe('複数のリポジトリ', () => {
  test('全体の中央値は、元の PR を合わせて計算し直す', async () => {
    const small: FakeRepo = {
      pulls: [
        {
          title: '✨ 大きい',
          opened: 5,
          merged: 4,
          files: [{ filename: 'src/b.ts', additions: 900, deletions: 0 }],
        },
      ],
    };
    const { report } = await run({ 'acme/web': web, 'acme/api': small });
    const table = report.overview?.sections[0]?.panels[0];
    // 行数は 10・10・10・900。中央値どうしの平均なら 455 になる
    expect(table).toMatchObject({
      rows: [
        ['acme/web', 3, '33.3（3）', 1, '10（3）'],
        ['acme/api', 1, '0（1）', 0, '900（1）'],
        ['全体', 4, '25（4）', 1, '10（4）'],
      ],
    });
  });

  test('数が足りる数字には数を添えず、1 つのリポジトリに寄っていればそう書く', async () => {
    const many: FakeRepo = {
      pulls: Array.from({ length: 24 }, (_, i) => ({
        title: '✨ 足す',
        opened: i + 1,
        merged: i + 0.5,
        // 直近だけ、CI が落ちる
        ci: i < 12 ? ['failure', 'success'] : ['success'],
      })),
    };
    const { report } = await run({ 'acme/big': many, 'acme/web': web }, { bucket: 'hour' });
    const output = report.overview?.sections[0];
    expect(output?.panels[0]).toMatchObject({
      rows: [
        ['acme/big', 24, 0, 0, 10],
        ['acme/web', 3, '33.3（3）', 1, '10（3）'],
        ['全体', 27, 3.7, 1, 10],
      ],
    });
    expect(output?.panels.at(-1)).toMatchObject({
      text: expect.stringContaining('27 本のうち 24 本が acme/big') as string,
    });
  });

  test('変わった所は、リポジトリごとに分ける', async () => {
    const dozen = (hours: number, ci: FakePull['ci']): FakePull[] =>
      Array.from({ length: 12 }, () => ({
        title: '✨ 足す',
        opened: hours,
        merged: hours - 1,
        ci: ci ?? [],
      }));
    const worse: FakeRepo = { pulls: [...dozen(30, ['success']), ...dozen(5, ['failure'])] };
    const { report } = await run({ 'acme/worse': worse, 'acme/web': web }, { bucket: 'hour' });
    const out = await temp();
    await write(report, out);
    const text = await readFile(join(out, 'report.md'), 'utf8');
    expect(text).toContain('### acme/worse\n\n- 悪くなった: 一発で通った PR の割合が');
    expect(text).toContain('acme/web には、大きく変わった数字が無いか');
  });

  test('まとめのページから、リポジトリのページへ行ける', async () => {
    const { report } = await run({ 'acme/web': web, 'acme/api': web });
    const out = await temp();
    expect(await write(report, out)).toEqual([
      'index.html',
      'acme--web.html',
      'acme--api.html',
      'report.md',
      'digest.txt',
      'summary.json',
    ]);
    expect(await readFile(join(out, 'index.html'), 'utf8')).toContain('href="acme--web.html"');
    expect(await readFile(join(out, 'acme--web.html'), 'utf8')).toContain('href="index.html"');
  });
});

describe('公開のレポート', () => {
  const secret = { 'acme/web': web, 'acme/himitsu': { ...web, private: true } };

  test('非公開リポジトリがあると止まる。名前は書かず、順番で伝える', async () => {
    const error = await run(secret).catch(String);
    expect(error).toContain('repos の 2 番目は非公開');
    expect(error).not.toContain('himitsu');
  });

  test('読めないリポジトリも、名前を書かずに伝える', async () => {
    const error = await run({ 'acme/web': web }, { repos: ['acme/web', 'acme/himitsu'] }).catch(
      String,
    );
    expect(error).toContain('repos の 2 番目を読めない');
    expect(error).not.toContain('himitsu');
  });

  test('audience の書き間違いは、公開向けの厳しいほうに倒す', async () => {
    const audience = 'Internal' as 'internal';
    await expect(run(secret, { audience })).rejects.toThrow('非公開');
  });

  test('internal なら、非公開リポジトリも入れられる', async () => {
    const { report } = await run(secret, { audience: 'internal' });
    expect(report.pages).toHaveLength(2);
  });

  test('自作のプラグインは、publish に書いたものだけを、どの出力にも出す', async () => {
    const plugins = [...standard(), waits];
    const hidden = await run({ 'acme/web': web }, { plugins });
    expect(hidden.report.dropped).toEqual(['waits']);
    const out = await temp();
    await write(hidden.report, out);
    expect(await contents(out)).not.toContain('自作');

    const shown = await run({ 'acme/web': web }, { plugins, publish: ['waits'] });
    expect(shown.report.dropped).toEqual([]);
    expect(stat(shown.report.pages[0], '自作の待ち')).toBe(2);
  });

  test('標準と同じ名前を付けても、標準のふりはできない', async () => {
    const plugins = [definePlugin({ ...waits, name: 'output' })];
    const ran = await run({ 'acme/web': web }, { plugins });
    expect(ran.report.dropped).toEqual(['output']);
  });

  test('標準の指標は、PR の題名も、外から渡した頼みごとの時刻も書かない', async () => {
    const { report } = await run(
      { 'acme/web': web },
      {
        repos: [
          {
            repo: 'acme/web',
            requests: { pattern: /Closes #(\d+)/u, startedAt: { '100': ago(41) } },
          },
        ],
      },
    );
    const out = await temp();
    await write(report, out);
    const text = await contents(out);
    expect(text).toContain('頼んでから最初のマージまで');
    expect(text).not.toContain('秘密の題名');
    expect(text).not.toContain('同時に進んでいた頼みごと');
  });
});

describe('自作のプラグイン', () => {
  test('HTML の部品を埋め込める。文字はエスケープされ、JSON には題名だけが出る', async () => {
    const { report } = await run({ 'acme/web': web }, { plugins: [waits], publish: ['waits'] });
    const out = await temp();
    await write(report, out);
    expect(await readFile(join(out, 'index.html'), 'utf8')).toContain('<em>&lt;b>そのまま</em>');
    const summary = await readFile(join(out, 'summary.json'), 'utf8');
    expect(summary).toContain('自作の部品');
    expect(summary).not.toContain('そのまま');
  });

  test('1 つ落ちても残りは出す。まとめの合計は、欠けたままでは出さない', async () => {
    const broken = definePlugin({
      ...waits,
      name: 'broken',
      collect({ repo }) {
        if (repo.name === 'acme/api') throw new Error('内側の訳');
        return [1];
      },
    });
    const { report } = await run(
      { 'acme/web': web, 'acme/api': web },
      { plugins: [broken, ...standard()], publish: ['broken'] },
    );
    expect(report.failures).toHaveLength(1);
    expect(report.overview?.sections[0]).toMatchObject({ plugin: 'broken', failed: true });
    expect(report.pages[1]?.sections[1]).toMatchObject({ plugin: 'output', failed: false });
    const out = await temp();
    await write(report, out);
    expect(await contents(out)).not.toContain('内側の訳');
  });

  test('設定の間違いは、読み始める前に伝える', async () => {
    const wrong = (config: Partial<Config>) => run({ 'acme/web': web }, config);
    await expect(wrong({ repos: [] })).rejects.toThrow('repos が空');
    await expect(wrong({ repos: ['acme'] })).rejects.toThrow('owner/name');
    await expect(wrong({ repos: ['acme/web', 'Acme/Web'] })).rejects.toThrow('2 回');
    await expect(wrong({ plugins: [waits, waits] })).rejects.toThrow('2 つある');
    await expect(wrong({ publish: ['typo'] })).rejects.toThrow('typo');
    // oxlint-disable-next-line eslint/no-script-url -- 断るのを確かめるため
    await expect(wrong({ digest: { url: 'javascript:alert(1)' } })).rejects.toThrow('digest');
    await expect(wrong({ digest: { most: 0 } })).rejects.toThrow('digest');
  });
});

describe('書き出し', () => {
  test('前の内側のページを残さない', async () => {
    const out = await temp();
    const both = { 'acme/web': web, 'acme/himitsu': { ...web, private: true } };
    const ran = await run(both, { audience: 'internal' });
    await write(ran.report, out);
    const alone = await run({ 'acme/web': web });
    await write(alone.report, out);
    const entries = await readdir(out);
    expect(entries.toSorted()).toEqual(['digest.txt', 'index.html', 'report.md', 'summary.json']);
    expect(await contents(out)).not.toContain('himitsu');
  });

  test('知らないファイルがあるフォルダには書かず、消しもしない', async () => {
    const out = await temp();
    await writeFile(join(out, 'taisetsu.txt'), 'x');
    const { report } = await run({ 'acme/web': web });
    await expect(write(report, out)).rejects.toThrow('sodatsu が書いたのではない');
    expect(await readdir(out)).toEqual(['taisetsu.txt']);
  });
});
