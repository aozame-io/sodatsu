import { describe, expect, test } from 'bun:test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { Fragment, h } from 'preact';
import { renderToString } from 'preact-render-to-string';

import { build, type Page, type RepoOptions, velocity, write } from '../src/index.ts';
import { pointsOf } from '../src/plugins/points.ts';
import { stacked } from '../src/render/charts.ts';
import { ago, fakeGitHub, type FakePull, type FakeRepo, NOW } from './fakeGitHub.ts';
import { temp } from './temp.ts';

async function run(repo: FakeRepo, options: Partial<RepoOptions> = {}) {
  const { api } = fakeGitHub({ 'acme/web': repo });
  const report = await build(
    { repos: [{ repo: 'acme/web', ...options }], plugins: [velocity], bucket: 'hour' },
    { api, now: NOW, cache: await temp() },
  );
  expect(report.failures).toEqual([]);
  return { report, page: report.pages[0] as Page };
}
const panels = (page: Page) => page.sections[0]?.panels ?? [];
const stat = (page: Page, label: string) => {
  const found = panels(page).find((p) => p.type === 'stat' && p.label.startsWith(label));
  return found?.type === 'stat' ? found.value : undefined;
};
const table = (page: Page, title: string) => {
  const found = panels(page).find((p) => p.type === 'table' && p.title.startsWith(title));
  return found?.type === 'table' ? found.rows : undefined;
};
const pull = (merged: number, over: Partial<FakePull> = {}): FakePull => ({
  title: '✨ 足す',
  opened: merged + 1,
  merged,
  ...over,
});

describe('何のための PR か', () => {
  const purposes = async (list: FakePull[], options?: Partial<RepoOptions>) => {
    const ran = await run({ pulls: list }, options);
    return (table(ran.page, '力の配り方') ?? []).map(([name, last]) => [name, last]);
  };

  test('題名の観点でまとめ、決まらなければラベルを見る', async () => {
    expect(
      await purposes([
        pull(1),
        pull(2, { title: '💄 色' }),
        pull(3, { title: '🐛 直す' }),
        pull(4, { title: '題名だけ', labels: ['bug'] }),
        pull(5, { title: 'chore: 上げる' }),
        pull(6, { title: '題名だけ' }),
        pull(7, { title: '題名だけ' }),
        pull(8, { title: '📝 書く' }),
      ]),
    ).toEqual([
      ['新しい機能', 25],
      ['直し', 25],
      ['保守と改善', 12.5],
      ['ドキュメント', 12.5],
      ['その他', 25],
    ]);
  });

  test('当てにしなかった手がかりを出す。無ければ出さない', async () => {
    const marked = (title: string, count: number) =>
      Array.from({ length: count }, (_, i) => pull(i + 1, { title, branch: 'fix/x' }));
    const title = 'このリポジトリでは当てにしなかった手がかり';
    const { page } = await run({
      pulls: [...marked('🐛 直す', 5), ...marked('♻️ 整える', 5), ...marked('題名だけ', 1)],
    });
    expect(table(page, title)).toEqual([['ブランチの名前', '直し', 50, 10]]);
    expect(table(page, '何を見て分けたか')).toContainEqual(['手がかりが無い', 1, 9.1]);
    const ran = await run({ pulls: marked('🐛 直す', 10) });
    expect(table(ran.page, title)).toBeUndefined();
  });

  test('何を見て分けたかを出す。分け方を設定で決めていれば出さない', async () => {
    const pulls = [
      pull(1),
      pull(2, { title: '題名だけ', labels: ['bug'] }),
      pull(3, { title: '題名だけ' }),
    ];
    const { page } = await run({ pulls });
    expect(table(page, '何を見て分けたか')).toEqual([
      ['題名の印', 1, 33.3],
      ['ラベル', 1, 33.3],
      ['手がかりが無い', 1, 33.3],
    ]);
    expect(table(page, '新しい 3 本')).toEqual([
      ['#1', '新しい機能', '題名の印（機能）'],
      ['#2', '直し', 'ラベル（bug）'],
      ['#3', 'その他', '手がかりが無い'],
    ]);
    const own = await run({ pulls }, { investments: [{ name: '障害', labels: ['bug'] }] });
    expect(table(own.page, '何を見て分けたか')).toBeUndefined();
  });

  test('Issue や課題のラベルも見る', async () => {
    const issue = {
      number: 100,
      created_at: ago(9),
      closed_at: ago(1),
      state: 'closed',
      state_reason: 'completed',
      user: { login: 'someone' },
      labels: [{ name: 'bug' }],
    };
    const { page } = await run({
      pulls: [pull(1, { title: '題名だけ', body: 'Closes #100' })],
      more: { issues: [issue] },
    });
    expect(table(page, '新しい 1 本')).toEqual([['#1', '直し', 'Issue や課題のラベル（bug）']]);
  });

  test('設定した分け方は、上から順に当てる', async () => {
    const investments = [
      { name: '障害', labels: ['incident'] },
      { name: '機能', title: /^✨/u },
    ];
    expect(
      await purposes(
        [pull(1, { labels: ['incident'] }), pull(2), pull(3, { title: '🐛 直す' }), pull(4)],
        { investments },
      ),
    ).toEqual([
      ['障害', 25],
      ['機能', 50],
      ['その他', 25],
    ]);
  });
});

describe('速さ', () => {
  test('直近とその前を、本数で比べる。見込みは 4 回分そろってから', async () => {
    const daily = (days: number) =>
      Array.from({ length: days }, (_, day) => [pull(day * 24 + 1), pull(day * 24 + 23)]).flat();
    const { page } = await run({ pulls: [...daily(6), pull(3), pull(4)] });
    expect(panels(page)[0]).toMatchObject({ value: 4, compare: { prev: 2 } });
    expect(stat(page, '次の')).toBe('2');
    const ran = await run({ pulls: daily(4) });
    expect(stat(ran.page, '次の')).toBeUndefined();
  });

  test('急に増えたら、前の回から出した見込みを出さない', async () => {
    const daily = Array.from({ length: 6 }, (_, day) => pull(day * 24 + 25));
    const { page } = await run({ pulls: [...daily, ...Array.from({ length: 9 }, () => pull(3))] });
    expect(stat(page, '直近')).toBe(9);
    expect(stat(page, '次の')).toBeUndefined();
  });

  test('最初の PR より前にかかる期間は、少ない回として数えない', async () => {
    const { page } = await run({ pulls: [pull(1), pull(30), pull(60)] });
    expect(table(page, '24時間ずつの速さ')?.map(([, count]) => count)).toEqual([1, 1]);
  });

  test('1 本も入っていなければ、何も出さない', async () => {
    const ran = await run({ pulls: [{ title: '✨ 足す', opened: 3 }] });
    expect(ran.page.sections).toEqual([]);
  });
});

describe('ポイント', () => {
  test('ラベルから数を読む', () => {
    expect(
      ['points: 3', 'SP 5', 'story-points/8', 'estimate:0.5'].map((label) => pointsOf([label])),
    ).toEqual([3, 5, 8, 0.5]);
    expect(['v3', 'p1', 'bug', 'points', 'sprint 3'].map((label) => pointsOf([label]))).toEqual([
      null,
      null,
      null,
      null,
      null,
    ]);
    expect(pointsOf(['大きさ 13'], /^大きさ (\d+)$/u)).toBe(13);
  });

  test('入った PR と、終わった Issue を足す。やらないと決めたものは入れない', async () => {
    const issue = (number: number, reason: string, label: string) => ({
      number,
      created_at: ago(9),
      closed_at: ago(2),
      state: 'closed',
      state_reason: reason,
      user: { login: 'someone' },
      labels: [{ name: label }],
    });
    const { page } = await run({
      pulls: [pull(1, { labels: ['points: 2'] }), pull(2)],
      more: { issues: [issue(100, 'completed', 'SP 5'), issue(101, 'not_planned', 'SP 8')] },
    });
    expect(stat(page, '終わったポイント')).toBe(7);
    const ran = await run({ pulls: [pull(1)] });
    expect(stat(ran.page, '終わったポイント')).toBeUndefined();
  });
});

describe('積み上げの棒', () => {
  test('名前と数はエスケープし、「その他」は決まった色にする', () => {
    const draw = (series: string[], points: { label: string; values: number[] }[]) =>
      renderToString(
        h(Fragment, null, stacked({ type: 'stacked', title: '型', unit: '本', series, points })),
      );
    const html = draw(
      ['<u>', 'その他'],
      [
        { label: '06/01', values: [2, 1] },
        { label: '06/02', values: [0, 0] },
      ],
    );
    // データの表に、どの数字もある
    const cells = [...html.matchAll(/<t[hd][^>]*>([^<]*)<\/t[hd]>/gu)].map((found) => found[1]);
    expect(cells).toEqual([
      '時期',
      '&lt;u>',
      'その他',
      '06/01',
      '2本',
      '1本',
      '06/02',
      '0本',
      '0本',
    ]);
    expect(html).toContain('#8a8a8a');
    expect(html).not.toContain('<u>');
    expect(draw(['a'], [])).toContain('まだ数字が無い');
  });

  test('ページと JSON に出る', async () => {
    const { report } = await run({ pulls: [pull(1), pull(30)] });
    const out = await temp();
    await write(report, out);
    expect(await readFile(join(out, 'index.html'), 'utf8')).toContain('najimu-chart-bar');
    expect(await readFile(join(out, 'summary.json'), 'utf8')).toContain('"stacked"');
  });
});
