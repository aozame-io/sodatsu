import { describe, expect, test } from 'bun:test';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { h } from 'preact';

import { type Config, definePlugin, median, standard, write } from '../src/index.ts';
import { ago } from './fakeGitHub.ts';
import { web, run, contents, stat } from './run.ts';
import { temp } from './temp.ts';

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
