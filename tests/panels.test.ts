/** 「指標」のページの、節の順番とパネルの並べ方 */
import { expect, test } from 'bun:test';

import { UiProvider } from '@najimu/ui/preact';
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';

import { build } from '../src/build.ts';
import { definePlugin, output, type Panel, type Plugin, standard } from '../src/index.ts';
import { WORDS } from '../src/render/byTerm.ts';
import { html } from '../src/render/html.ts';
import { panelsOf } from '../src/render/panels.ts';
import { fakeGitHub, NOW } from './fakeGitHub.ts';
import { period } from './rows.ts';
import { temp } from './temp.ts';

const text = (panels: readonly Panel[]): string =>
  renderToString(h(UiProvider, { locale: 'ja-JP', words: WORDS }, panelsOf(panels, period)));
const bars = (title: string): Panel => ({
  type: 'bars',
  title,
  points: [{ label: 'a', value: 1 }],
});
const table: Panel = { type: 'table', title: '確かめる表', head: ['名前', '数'], rows: [['a', 1]] };

test('確かめるための表は、たたんでおく。中身は消さない', () => {
  expect(text([table])).not.toContain('<details');
  const folded = text([{ ...table, folded: true }]);
  expect(folded).toMatch(/<details(?![^>]* open)[^>]*>.*確かめる表.*<table/su);
});

test('続いているグラフは横に並べ、1 つだけなら幅いっぱいにする', () => {
  const grids = (panels: readonly Panel[]): number => text(panels).split('najimu-grid').length - 1;
  expect(grids([bars('1 つ目'), bars('2 つ目')])).toBeGreaterThan(0);
  expect(grids([bars('1 つ目'), table, bars('2 つ目')])).toBe(0);
});

const written = async (extra: readonly Plugin[] = []): Promise<string> => {
  const { api } = fakeGitHub({
    'acme/web': {
      pulls: Array.from({ length: 12 }, (_, i) => ({
        title: '✨ 足す',
        opened: i + 2,
        merged: i + 1,
      })),
    },
  });
  const plugins = [output, ...standard().filter(({ name }) => name !== output.name), ...extra];
  const report = await build(
    { repos: ['acme/web'], plugins, audience: 'internal' },
    { api, now: NOW, cache: await temp() },
  );
  const [page] = report.pages;
  if (page === undefined) throw new Error('ページが無い');
  return html(report, page, { home: 'index.html', repos: [] });
};

test('節は、目次と同じ分類の順に並ぶ', async () => {
  const made = await written();
  const found = (pattern: RegExp): string[] =>
    [...made.matchAll(pattern)].map(([, id]) => id ?? '');
  const sections = found(/<section id="(section-[^"]+)"/gu);
  const nav = found(/<a [^>]*href="#(section-[^"]+)"/gu);
  expect(sections.length).toBeGreaterThan(5);
  // 「変わった所」のリンクもあるので、目次は最後に出てくる並び
  expect(nav.slice(-sections.length)).toEqual(sections);
  expect(sections[0]).not.toBe('section-output');
});

/** その節の、開いているかと、見出しの文字 */
function headIn(made: string, plugin: string): { open: boolean; text: string } {
  const [, attributes = '', summary = ''] =
    new RegExp(
      `<section id="section-${plugin}"[^>]*><details([^>]*)><summary>(.*?)</summary>`,
      'su',
    ).exec(made) ?? [];
  return { open: / open/u.test(attributes), text: summary.replaceAll(/<[^>]+>/gu, '') };
}
const own = (name: string, panels: readonly Panel[]): Plugin =>
  definePlugin({
    name,
    group: 'うちの分類',
    collect: () => null,
    panels: () => panels,
    findings: () => [
      { tone: 'bad', text: '1 つ目' },
      { tone: 'bad', text: '2 つ目' },
      { tone: 'thin', text: '比べていない' },
    ],
  });
const stat = (label: string, value: number): Extract<Panel, { type: 'stat' }> => ({
  type: 'stat',
  label,
  value,
  unit: '分',
});

test('先頭の分類だけを開き、ほかの節は、見出しに数字と、変わった所の数を出す', async () => {
  const made = await written([
    own('first', [table, stat('最初の数字', 3), stat('次の数字', 4)]),
    own('marked', [stat('最初の数字', 3), { ...stat('大事な数字', 5), headline: true }]),
    own('bare', [table]),
  ]);
  expect(headIn(made, 'cycle-time').open).toBe(true);
  expect(headIn(made, 'output').open).toBe(false);
  const first = headIn(made, 'first');
  expect(first.open).toBe(false);
  expect(first.text).toContain('最初の数字 3分');
  expect(first.text).toContain('悪くなった 2か所');
  expect(first.text).not.toContain('数が足りない');
  expect(headIn(made, 'marked').text).toContain('大事な数字 5分');
  // 数字の無い節をたたむと、何も分からない
  expect(headIn(made, 'bare').open).toBe(true);
});
