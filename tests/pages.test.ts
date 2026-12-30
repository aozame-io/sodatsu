import { describe, expect, test } from 'bun:test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { FlagIcon } from '@najimu/icons/preact';

import { LIMITS } from '../src/findings.ts';
import { build, type Config, definePlugin, write } from '../src/index.ts';
import { sum } from '../src/math.ts';
import { HOUR } from '../src/time.ts';
import { compareAll } from '../src/view/compare.ts';
import { METRICS, titleOf } from '../src/view/metrics.ts';
import { termOf } from '../src/view/term.ts';
import { ago, fakeGitHub, type FakePull, NOW as FAKE_NOW } from './fakeGitHub.ts';
import { must } from './must.ts';
import { temp } from './temp.ts';

describe('書き出したページ', () => {
  const mine = definePlugin({
    name: 'mine',
    title: '自作の節',
    icon: FlagIcon,
    group: '自分の分類',
    collect: () => null,
    panels: () => [{ type: 'stat', label: '自作', value: 1 }],
    findings: () => [{ tone: 'neutral', text: '自作の気づき。' }],
  });
  const many = (from: number, opened: number, fails: boolean): FakePull[] =>
    Array.from({ length: 12 }, (_, i) => ({
      title: '✨ 秘密の題名',
      opened: from + i + opened,
      merged: from + i,
      main: 'success',
      ...(fails && i < 6 ? { ci: ['failure', 'success'] } : {}),
    }));
  // その前の 24 時間より前から、PR がある
  const pulls = [...many(25, 0.5, false), ...many(1, 3.217, true), { title: '前から', opened: 60 }];
  async function page(config: Partial<Config>) {
    const dir = await temp();
    const { api } = fakeGitHub({ 'acme/web': { pulls } });
    const report = await build(
      { repos: ['acme/web'], ...config },
      { api, now: FAKE_NOW, cache: join(dir, 'cache') },
    );
    await write(report, join(dir, 'out'));
    return { report, html: await readFile(join(dir, 'out', 'index.html'), 'utf8') };
  }

  test('公開向けのページには、PR の題名も、1 本ごとの時刻も入らない', async () => {
    const { report, html } = await page({});
    expect(report.pages[0]?.screen?.view.pages).toEqual(['digest', 'report', 'board']);
    expect(report.pages[0]?.screen?.rows).toBeNull();
    expect(html).toContain('id="app"');
    expect(html).not.toContain('秘密の題名');
    // 棒の境目は、いまから 3 時間ごとなどの時刻で、PR の時刻ではない
    const times = pulls
      .flatMap((pr) => [pr.opened, pr.merged ?? 0].map((at) => Date.parse(ago(at))))
      .filter((time) => (FAKE_NOW - time) % (HOUR / 2) !== 0);
    expect(times.filter((time) => html.includes(String(time)))).toEqual([]);
  });

  test('公開向けの棒は、1 時間より細かくならない', async () => {
    const { report } = await page({});
    const steps = Object.values(report.pages[0]?.screen?.numbers ?? {}).flatMap(({ merged }) =>
      merged.bars.map(({ from, to }) => to - from),
    );
    expect(Math.min(...steps)).toBeGreaterThanOrEqual(HOUR);
    await expect(page({ view: { hours: 6 } })).rejects.toThrow('hours は 8 から');
  });

  test('公開向けでは、題名と時刻の要る見せ方を選ぶと止まる', async () => {
    await expect(page({ view: { pages: ['timeline'] } })).rejects.toThrow(
      '公開のレポートでは出せない',
    );
    await expect(page({ view: { panels: ['falls'] } })).rejects.toThrow(
      '公開のレポートでは出せない',
    );
  });

  test('内側向けには、1 本ずつの PR も渡す', async () => {
    const { report, html } = await page({ audience: 'internal' });
    expect(report.pages[0]?.screen?.rows?.pulls).toHaveLength(24);
    expect(html).toContain('秘密の題名');
    // 内訳を足すと、マージまでの時間になる
    report.pages[0]?.screen?.rows?.pulls.forEach(({ wait, spent }) => {
      expect(sum(spent.map(({ minutes }) => minutes))).toBeCloseTo(wait, 0);
    });
  });

  test('report だけにすると、画面のプログラムを入れない', async () => {
    const { report, html } = await page({ view: { pages: ['report'] } });
    expect(report.pages[0]?.screen).toBeNull();
    expect(html).not.toContain('id="app"');
    expect(html).not.toContain('type="module"');
  });

  test('画面の「変わった所」は、レポートと同じ文になる。画面に無いものは、別に渡す', async () => {
    const { report } = await page({ audience: 'internal' });
    const { screen: shown, findings } = must(report.pages[0]);
    const own = METRICS.map((metric) => titleOf(metric, 'main'));
    const fromReport = findings.filter(({ text }) =>
      own.some((title) => text.startsWith(`${title}が、`)),
    );
    const fromScreen = compareAll(must(shown), termOf(FAKE_NOW, 24), LIMITS).flatMap(
      ({ metric, finding }) =>
        // 本数の増減は、レポートでは文にしない
        finding === null || finding.tone === 'thin' || metric.id === 'merged' ? [] : [finding],
    );
    const texts = (list: readonly { text: string }[]) => list.map(({ text }) => text).toSorted();
    expect(texts(fromScreen)).toEqual(texts(fromReport));
    expect(fromReport.length).toBeGreaterThanOrEqual(2);
  });

  test('自作のプラグインの「変わった所」と節も、画面で使える', async () => {
    const { report, html } = await page({
      plugins: [mine],
      publish: ['mine'],
      view: { panels: ['report:mine'] },
    });
    expect(report.pages[0]?.screen?.findings['24']?.map(({ text }) => text)).toEqual([
      '自作の気づき。',
    ]);
    expect(html).toContain('data-section="mine"');
    // アイコンは見出しに付く。JSON には関数も SVG も書かない
    expect(/<h2[^>]*><svg[^>]*>.*?自作の節<\/h2>/u.test(html)).toBe(true);
    expect(html).toContain('data-group="自分の分類"');
    expect(html).toContain('href="#section-mine"');
  });
});

test('画面の見た目と、レポートの見た目で、同じクラスの名前を使わない（同じページに両方入る）', async () => {
  const names = (css: string): Set<string> =>
    new Set([...css.matchAll(/\.([a-z][\w-]*)(?=[^{}]*\{)/gu)].map((found) => found[1] ?? ''));
  const read = (path: string) => readFile(join(import.meta.dirname, '..', path), 'utf8');
  const report =
    /const PAGE_CSS = `([\s\S]*?)`;/u.exec(await read('src/render/styles.ts'))?.[1] ?? '';
  const app = names(await read('src/client/app.css'));
  expect(names(report).has('num')).toBe(true);
  expect([...names(report)].filter((name) => app.has(name))).toEqual([]);
});
