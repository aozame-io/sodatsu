/** 「指標」のページの、節の順番とパネルの並べ方 */
import { expect, test } from 'bun:test';

import { UiProvider } from '@najimu/ui/preact';
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';

import { build } from '../src/build.ts';
import { output, type Panel, standard } from '../src/index.ts';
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

test('節は、目次と同じ分類の順に並ぶ', async () => {
  const { api } = fakeGitHub({
    'acme/web': {
      pulls: Array.from({ length: 12 }, (_, i) => ({
        title: '✨ 足す',
        opened: i + 2,
        merged: i + 1,
      })),
    },
  });
  const plugins = [output, ...standard().filter(({ name }) => name !== output.name)];
  const report = await build(
    { repos: ['acme/web'], plugins, audience: 'internal' },
    { api, now: NOW, cache: await temp() },
  );
  const [page] = report.pages;
  if (page === undefined) throw new Error('ページが無い');
  const made = await html(report, page, { home: 'index.html', repos: [] });
  const found = (pattern: RegExp): string[] =>
    [...made.matchAll(pattern)].map(([, id]) => id ?? '');
  const sections = found(/<section id="(section-[^"]+)"/gu);
  const nav = found(/<a [^>]*href="#(section-[^"]+)"/gu);
  expect(sections.length).toBeGreaterThan(5);
  // 「変わった所」のリンクもあるので、目次は最後に出てくる並び
  expect(nav.slice(-sections.length)).toEqual(sections);
  expect(sections[0]).not.toBe('section-output');
});
