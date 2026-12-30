import { describe, expect, test } from 'bun:test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { standard, write } from '../src/index.ts';
import type { FakePull, FakeRepo } from './fakeGitHub.ts';
import { run, web, stat } from './run.ts';
import { temp } from './temp.ts';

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
        { title: '前から', opened: 60, ci: [] },
      ],
    };
    const cache = await temp();
    // 落ちた回のジョブを読む分は、ciFalls.test.ts と ciStatus.test.ts で見る
    const only = { plugins: standard({ without: ['ci-falls', 'ci-workflows'] }) };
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
    const worse: FakeRepo = {
      pulls: [...dozen(30, ['success']), ...dozen(5, ['failure']), { title: '前から', opened: 60 }],
    };
    const { report } = await run(
      { 'acme/worse': worse, 'acme/web': web },
      {
        bucket: 'hour',
        // 落ちたままの main は、前と比べなくても「変わった所」に出る
        plugins: standard({ without: ['ci-status'] }),
      },
    );
    const out = await temp();
    await write(report, out);
    const text = await readFile(join(out, 'report.md'), 'utf8');
    expect(text).toContain('### acme/worse\n\n- 悪くなった: 一発で通った PR の割合が');
    expect(text).toContain('acme/web には、大きく変わった数字が無いか');
  });

  test('その前のデータがそろっていないリポジトリでは、変わったと言わず、そう書く', async () => {
    const dozen = (hours: number, ci: FakePull['ci']): FakePull[] =>
      Array.from({ length: 12 }, () => ({
        title: '✨ 足す',
        opened: hours,
        merged: hours - 1,
        ci: ci ?? [],
      }));
    // 直近とその前に 12 本ずつあっても、その前の 24 時間のうち 6 時間ぶんしか無い
    const young: FakeRepo = { pulls: [...dozen(30, ['success']), ...dozen(5, ['failure'])] };
    const old: FakeRepo = { pulls: [...(young.pulls ?? []), { title: '前から', opened: 60 }] };
    const { report } = await run({ 'acme/young': young, 'acme/old': old }, { bucket: 'hour' });
    const [first, second] = report.pages;
    expect(first?.findings).toEqual([]);
    expect(first?.lack).toContain('その前の24時間のデータがそろっていない');
    expect(second?.findings.map(({ tone }) => tone)).toContain('bad');
    expect(second?.lack).toBe('');
    expect(report.overview?.lack).toContain('acme/young は、');
    const out = await temp();
    await write(report, out);
    const digest = await readFile(join(out, 'digest.txt'), 'utf8');
    expect(digest).toContain('acme/young は、その前の24時間のデータがそろっていない');
    expect(digest).toContain('acme/old 悪くなった');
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
