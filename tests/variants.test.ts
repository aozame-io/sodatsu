import { expect, test } from 'bun:test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { build, type Config, definePlugin, standard, write } from '../src/index.ts';
import type { Page } from '../src/report.ts';
import { fakeGitHub, type FakePull, type FakeRepo, NOW } from './fakeGitHub.ts';
import { must } from './must.ts';
import { temp } from './temp.ts';

/** 40 日前から、8 時間に 1 本。直近の 7 日だけ、待ちが長い */
const pulls = Array.from({ length: 120 }, (_, i): FakePull => ({
  title: '✨ 足す',
  opened: i * 8 + 7,
  merged: i * 8 + (i < 21 ? 1 : 6),
  minutes: i < 21 ? 9 : 5,
}));
async function make(config: Partial<Config> = {}) {
  const repo: FakeRepo = { pulls };
  const { api } = fakeGitHub({ 'acme/web': repo, 'acme/api': repo });
  const cache = await temp();
  const report = await build(
    { repos: ['acme/web'], audience: 'internal', ...config },
    { api, now: NOW, cache },
  );
  expect(report.failures).toEqual([]);
  const out = join(cache, 'out');
  await write(report, out);
  return { report, html: await readFile(join(out, 'index.html'), 'utf8') };
}
const valueIn = (page: Page, hours: number, plugin: string, label: string) => {
  const panels = must(page.variants.find((one) => one.hours === hours)).panels[plugin] ?? [];
  const found = panels.find((panel) => panel.type === 'stat' && panel.label === label);
  return found?.type === 'stat' ? found : undefined;
};

test('付いてくる指標は、どれも、期間を選ぶとどうなるかを決めてある', () => {
  const undecided = standard({ with: 'all' }).filter(({ follows }) => follows === undefined);
  expect(undecided.map(({ name }) => name)).toEqual([]);
});

test('選べる長さごとに、その長さの数字を作る', async () => {
  const { report } = await make();
  const page = must(report.pages[0]);
  expect(page.variants.map(({ hours }) => hours)).toEqual([14 * 24, 28 * 24, 90 * 24]);
  // 7 日なら 21 本、14 日なら 42 本
  const two = must(valueIn(page, 14 * 24, 'velocity', '直近14日に入った PR'));
  expect(two).toMatchObject({ value: 42, compare: { prev: 42 } });
});

test('長さに合わせると言う指標のパネルは、ほかの長さの名前を、断りなく使わない', async () => {
  const { report } = await make({ plugins: standard({ with: 'all' }) });
  const page = must(report.pages[0]);
  const { panels } = must(page.variants.find(({ hours }) => hours === 14 * 24));
  const old = Object.entries(panels).filter(
    ([name, list]) =>
      !['ci-time', 'ci-workflows'].includes(name) && JSON.stringify(list).includes('直近7日'),
  );
  expect(old.map(([name]) => name)).toEqual([]);
  // ジョブだけは、回数を絞って読んだ 7 日の分だと書き、前と比べない
  const idle = must(valueIn(page, 14 * 24, 'ci-time', 'うち、何も動いていない時間'));
  expect(idle.hint).toContain('直近7日から選んだ');
  expect(idle.compare).toBeUndefined();
  expect(JSON.stringify(panels['ci-workflows'])).toContain('ジョブごと、直近7日から選んだ');
});

test('変わった所も、長さごとに言う。その前がそろわない長さでは、比べない', async () => {
  const { report } = await make();
  const page = must(report.pages[0]);
  const says = (list: Page['findings']) =>
    list.some(({ text }) => text.includes('CI にかかる時間'));
  expect(says(page.findings)).toBe(true);
  const [two, four] = page.variants;
  expect(two?.lack).toBe('');
  expect(four?.lack).toContain('その前の28日のデータがそろっていない');
  expect(four?.findings.some(({ compared }) => compared)).toBe(false);
  expect(Object.keys(page.screen?.findings ?? {})).toEqual(['168', '336', '672', '2160']);
});

test('HTML には、違う所だけを長さごとに書き、レポートの長さのほかは隠しておく', async () => {
  const { html } = await make();
  expect(html).toContain('直近14日に入った PR');
  const terms = [...html.matchAll(/<div data-terms="([\d ]+)"( hidden)?/gu)];
  expect(terms.length).toBeGreaterThan(0);
  expect(
    terms.filter(
      ([, hours = '', hidden]) => hours.split(' ').includes('168') === (hidden !== undefined),
    ),
  ).toEqual([]);
  // 全期間のグラフは 1 回だけ
  expect(html.split('1日ごとの、PR の CI にかかる時間（中央値）</h3>').length - 1).toBe(1);
});

test('並べただけのレポートには、ほかの長さを入れない', async () => {
  const { report, html } = await make({ view: { pages: ['report'] } });
  expect(report.pages[0]?.variants).toEqual([]);
  expect(html).not.toContain('data-terms');
  expect(html).not.toContain('期間を選んでも変わらない');
});

test('follows を書かない自作の指標は、レポートの長さのままだと断る', async () => {
  const mine = definePlugin({
    name: 'mine',
    collect: () => null,
    panels: () => [{ type: 'stat', label: '自作', value: 1 }],
    findings: () => [{ tone: 'neutral', text: '自作の気づき。' }],
  });
  const { report, html } = await make({ plugins: [mine] });
  expect(html).toContain('直近7日の数字。期間を選んでも変わらない。');
  expect(report.pages[0]?.variants.flatMap(({ findings }) => findings)).toEqual([]);
});

test('まとめのページでも、リポジトリごとの表と変わった所が、長さごとに変わる', async () => {
  const { report } = await make({ repos: ['acme/web', 'acme/api'] });
  const { variants } = must(report.overview ?? undefined);
  const two = must(variants.find(({ hours }) => hours === 14 * 24));
  expect(JSON.stringify(two.panels['velocity'])).toContain('直近14日');
  expect(new Set(variants[1]?.findings.map(({ repo }) => repo)).size).toBeLessThanOrEqual(2);
  expect(variants[1]?.lack).toContain('その前の28日');
});
