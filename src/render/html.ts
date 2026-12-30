/** ページを 1 枚の HTML にする。Najimu の部品を作るときに HTML にして、スタイルごと入れる。 */

import {
  AppLayout,
  DataList,
  Disclosure,
  Heading,
  Link,
  Muted,
  Notice,
  Stack,
  UiProvider,
} from '@najimu/ui/preact';
import { type ComponentChild, h } from 'preact';
import { renderToString } from 'preact-render-to-string';

import { ENOUGH } from '../findings.ts';
import type { Period } from '../period.ts';
import { GROUPS, OTHER } from '../plugin.ts';
import type { Page, Report, Section } from '../report.ts';
import { HOUR, stamp } from '../time.ts';
import { datedOf } from '../variants.ts';
import { byTerm, WORDS } from './byTerm.ts';
import { anchorOf, findingsOf, type Links } from './changes.ts';
import { client } from './client.ts';
import { foldable, headOf } from './fold.ts';
import { panelsOf } from './panels.ts';
import { stylesFor } from './styles.ts';

// Najimu と同じ Geist と Noto Sans JP。ネットが無いときは端末の書体になる
const FONTS =
  'https://fonts.googleapis.com/css2?family=Geist:wght@400..700&amp;family=Noto+Sans+JP:wght@400..700&amp;display=swap';
const escape = (text: string): string =>
  text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

/** 触れる見せ方が動くまで、全部の指標を隠す。JavaScript が動かないか、途中で落ちたときは、隠さずに見せる */
const BOOT_JS = `document.documentElement.classList.add('js');addEventListener('error',()=>{if(!document.getElementById('app')?.hasChildNodes())document.documentElement.classList.remove('js')})`;
/** script の中に置いても、途中で閉じないようにする */
const json = (value: unknown): string => JSON.stringify(value).replaceAll('<', String.raw`\u003c`);

const HOW = 'https://github.com/aozame-io/sodatsu#readme';

const hoursIn = ({ last }: Period): number => (last[1] - last[0]) / HOUR;

/** 節の中身。期間に合わせられるものは、選べる長さごとに作る */
function insideOf(section: Section, period: Period, page: Page): ComponentChild[] {
  const nodes = panelsOf(section.panels, period);
  if (page.screen === null) return nodes;
  const others = page.variants.flatMap(({ hours, period: own, panels }) => {
    const given = panels[section.plugin];
    if (given === undefined) return [];
    const made = panelsOf(given, own);
    return [{ hours, nodes: made.length === 0 ? [h(Muted, null, '出すものが無い。')] : made }];
  });
  return byTerm({ hours: hoursIn(period), nodes }, others);
}

/** 見出しの数字と変わった所も、選べる長さごとに作る */
function titleIn(section: Section, period: Period, page: Page): ComponentChild[] {
  const { findings, lack } = page;
  const own = headOf(section, { panels: section.panels, findings, period, lack });
  if (page.screen === null || section.follows === undefined) return [own];
  const others = page.variants.map((variant) => ({
    hours: variant.hours,
    nodes: [
      headOf(section, { ...variant, panels: variant.panels[section.plugin] ?? section.panels }),
    ],
  }));
  return byTerm({ hours: hoursIn(period), nodes: [own] }, others);
}

const sectionOf = (
  section: Section,
  period: Period,
  page: Page,
  first: string | undefined,
): ComponentChild =>
  h(
    'section',
    {
      id: anchorOf(section.plugin),
      // 画面の「ボード」が、この節を写して使う
      'data-section': section.plugin,
      'data-title': section.title,
      'data-group': section.group,
      'data-lead': section.lead,
    },
    h(Disclosure, {
      title: titleIn(section, period, page),
      open: section.group === first || !foldable(section),
      children: h(
        Stack,
        { gap: 'm' },
        section.lead === '' ? null : h(Muted, null, section.lead),
        page.screen === null || section.failed || datedOf(section, period) === ''
          ? null
          : h(Muted, null, datedOf(section, period)),
        section.failed
          ? h(Notice, {
              tone: 'warning',
              title: '取れなかった',
              children: '集めている途中で落ちた。訳は、作ったときのログにある。',
            })
          : insideOf(section, period, page),
      ),
    }),
  );

const ORDER: readonly string[] = GROUPS;
const rankOf = (group: string): number => {
  if (group === OTHER) return ORDER.length + 1;
  return ORDER.includes(group) ? ORDER.indexOf(group) + 1 : ORDER.length;
};
/** 分類ごとの並び。GROUPS の順で、知らない分類はその後ろ */
function byGroup<T extends { group: string }>(items: readonly T[]): [string, T[]][] {
  return [...Map.groupBy(items, ({ group }) => group)].toSorted(
    ([a], [b]) => rankOf(a) - rankOf(b),
  );
}

/** これより少なければ、目次は出さない */
const CONTENTS = 4;
/** 節が多いので、分類ごとの目次から飛べるようにする */
const contentsOf = (sections: readonly Section[]): ComponentChild =>
  sections.length < CONTENTS
    ? null
    : h(Disclosure, {
        title: `目次（${sections.length}）`,
        level: 2,
        children: h(DataList, {
          items: byGroup(sections).map(([name, list]) => ({
            name,
            value: h(
              Stack,
              { row: true, gap: 'l' },
              list.map(({ plugin, title }) => h(Link, { href: `#${anchorOf(plugin)}` }, title)),
            ),
          })),
        }),
      });

export const titleOf = (page: Page, all: readonly Page[]): string =>
  page.repo === null ? `${all.length} つのリポジトリの開発レポート` : `${page.repo} の開発レポート`;

/** まとめのページの表の読み方 */
export const readingOf = (page: Page): string =>
  page.repo === null
    ? `表の「33.3（3）」は、数えた数が 3 しか無い 33.3。数えた数が ${ENOUGH} に届かないものに付く。1 つの違いで大きく動く。`
    : '';

export async function html(report: Report, page: Page, links: Links): Promise<string> {
  const { period } = report;
  const groups = byGroup(page.sections);
  const title = titleOf(page, report.pages);
  const lead = `${stamp(period.now, period.tz).slice(0, 16).replaceAll('-', '/').replace('T', ' ')} 時点。「直近」は ${period.label}。グラフの 1 本は${period.bucketLabel}。`;
  const body = h(
    UiProvider,
    { locale: 'ja-JP', theme: 'system', words: WORDS },
    h(AppLayout, {
      title: page.repo?.split('/')[1] ?? 'まとめ',
      width: 'l',
      ...(page.repo === null || links.repos.length === 0
        ? {}
        : { back: { href: links.home, label: 'まとめ' } }),
      // 画面の「指標」が、この中身を移して見せる
      children: h(
        'div',
        { class: 'whole' },
        h(
          Stack,
          { gap: 'xl' },
          h(
            // 画面は、選んだ期間を言う見出しに替える
            'div',
            { 'data-head': '' },
            h(Heading, { level: 1 }, title),
            h(Muted, null, lead),
            page.repo === null
              ? h(
                  'nav',
                  { 'aria-label': 'リポジトリ', class: 'plain' },
                  h(
                    Stack,
                    { row: true, gap: 'l' },
                    links.repos.map(({ name, href }) => h(Link, { href }, name)),
                  ),
                )
              : null,
          ),
          readingOf(page) === '' ? null : h(Muted, null, readingOf(page)),
          byTerm(
            { hours: hoursIn(period), nodes: [findingsOf(page, report.pages, links)] },
            page.screen === null
              ? []
              : page.variants.map(({ hours, findings, lack }) => ({
                  hours,
                  nodes: [findingsOf({ ...page, findings, lack }, report.pages, links)],
                })),
          ),
          h('div', { class: 'plain' }, contentsOf(page.sections)),
          // 目次と同じ順。順番が違うと、目次から飛んだ先の前後が分からない
          groups.flatMap(([, list]) =>
            list.map((section) => sectionOf(section, period, page, groups[0]?.[0])),
          ),
          page.notes.length === 0
            ? null
            : h(Notice, {
                tone: 'neutral',
                title: '読むときの注意',
                children: h(
                  'ul',
                  null,
                  page.notes.map((note) => h('li', null, note)),
                ),
              }),
          h(Muted, null, h(Link, { href: HOW }, '数え方（sodatsu の README）')),
        ),
      ),
    }),
  );
  const { screen } = page;
  const { script, style } = screen === null ? { script: '', style: '' } : await client();
  const content = renderToString(body);
  const css = await stylesFor(`${content}${script}`, screen !== null);
  return `<!DOCTYPE html>
<html lang="ja" data-najimu-theme="system"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${escape(title)}</title>
<link rel="stylesheet" href="${FONTS}">
<style>${css}${style}</style>${screen === null ? '' : `<script>${BOOT_JS}</script>`}</head>
<body>${screen === null ? '' : '<div id="app"></div>'}<div id="report">${content}</div>${
    screen === null
      ? ''
      : `<script type="application/json" id="screen">${json({ ...screen, links, live: report.live === true })}</script><script type="module">${script}</script>`
  }</body></html>
`;
}
