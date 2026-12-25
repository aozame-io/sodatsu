/** ページを 1 枚の HTML にする。Soroe UI の部品を作るときに HTML にして、スタイルごと入れる。 */
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import {
  AppLayout,
  Badge,
  DataList,
  Disclosure,
  Heading,
  ja,
  Link,
  List,
  Muted,
  Notice,
  Stack,
  UiProvider,
} from '@soroe/ui/preact';
import { type ComponentChild, h } from 'preact';
import { renderToString } from 'preact-render-to-string';

import { ENOUGH } from '../findings.ts';
import type { Period } from '../period.ts';
import { type Finding, GROUPS, OTHER } from '../plugin.ts';
import type { Page, Report, Section } from '../report.ts';
import { stamp } from '../time.ts';
import { escape } from './charts.ts';
import { client } from './client.ts';
import { panelsOf } from './panels.ts';

// Soroe と同じ Geist と Noto Sans JP。ネットが無いときは端末の書体になる
const FONTS =
  'https://fonts.googleapis.com/css2?family=Geist:wght@400..700&amp;family=Noto+Sans+JP:wght@400..700&amp;display=swap';
const PAGE_CSS = `
:root{--soroe-font:"Geist","Noto Sans JP",system-ui,sans-serif}
body{margin:0}
[data-section]{scroll-margin-top:calc(var(--soroe-control-xl) + var(--soroe-space-l))}
.js #report{display:none}
.chart svg{width:100%;height:auto;display:block}.chart text{font-family:var(--soroe-font);font-size:11px;fill:var(--soroe-text-muted)}
/* 狭い画面で縮めると、目盛りの字が読めない。縮めずに横へ送り、新しい右端から見せる */
@media(max-width:640px){.chart{overflow-x:auto;direction:rtl}.chart>*{direction:ltr}.chart svg{min-width:620px}.chart text{font-size:14px}}
.grid{stroke:var(--soroe-border)}.bar,.dot{fill:var(--soroe-accent)}.dot{stroke:var(--soroe-surface);stroke-width:2;opacity:0}g:hover>.dot{opacity:1}
.hit{fill:transparent}g:hover>.hit{fill:var(--soroe-surface-hover)}.line{fill:none;stroke:var(--soroe-accent);stroke-width:2;stroke-linejoin:round}
:root{--s1:#257de0;--s2:#f47230;--s3:#00b894;--s4:#f2a600;--s5:#ee7fac;--s6:#008a17;--s7:#6a4ce2;--rest:#9a9a9a}
@media(prefers-color-scheme:dark){:root{--s1:#338ced;--s2:#e76624;--s3:#00a888;--s4:#d28e05;--s5:#e24d8b;--s6:#0aac23;--s7:#9887ef;--rest:#7d7d7d}}
.legend{display:flex;flex-wrap:wrap;gap:var(--soroe-space-xs) var(--soroe-space-m);font-size:var(--soroe-text-s);margin-block-end:var(--soroe-space-s)}
.legend i{display:inline-block;inline-size:10px;block-size:10px;border-radius:2px;margin-inline-end:var(--soroe-space-xs)}
.hbars{display:grid;grid-template-columns:max-content 1fr max-content;gap:var(--soroe-space-xs) var(--soroe-space-m);align-items:center;font-size:var(--soroe-text-s)}
.hbars i{display:block;block-size:var(--soroe-space-m);border-radius:0 var(--soroe-radius-s) var(--soroe-radius-s) 0;background:var(--soroe-accent);min-inline-size:2px}
.hbars div:nth-child(3n),.num{font-variant-numeric:tabular-nums;text-align:end}
#tip{position:fixed;pointer-events:none;background:var(--soroe-text);color:var(--soroe-bg);font-size:var(--soroe-text-s);padding:var(--soroe-space-2xs) var(--soroe-space-s);border-radius:var(--soroe-radius-s);display:none;z-index:9}
@media print{.soroe-card,.soroe-stat{break-inside:avoid}}`;
const TIP_JS = `const tip=document.getElementById('tip');document.addEventListener('pointermove',(e)=>{const g=e.target.closest&&e.target.closest('[data-tip]');if(!g){tip.style.display='none';return}tip.textContent=g.dataset.tip;tip.style.display='block';tip.style.left=Math.min(e.clientX+12,innerWidth-tip.offsetWidth-8)+'px';tip.style.top=(e.clientY-32)+'px'});`;

/** 触れる見せ方が動くまで、全部の指標を隠す。JavaScript が動かないか、途中で落ちたときは、隠さずに見せる */
const BOOT_JS = `document.documentElement.classList.add('js');addEventListener('error',()=>{if(!document.getElementById('app')?.hasChildNodes())document.documentElement.classList.remove('js')})`;
/** script の中に置いても、途中で閉じないようにする */
const json = (value: unknown): string => JSON.stringify(value).replaceAll('<', String.raw`\u003c`);

const HOW = 'https://github.com/aozame-io/sodatsu#readme';

/** 節の場所。目次と「変わった所」から飛ぶ。プラグインの名前は、ほかの id と重ならないように頭に付ける */
const anchorOf = (plugin: string): string => `section-${plugin}`;

const sectionOf = (section: Section, period: Period): ComponentChild =>
  h(
    'section',
    {
      id: anchorOf(section.plugin),
      // 画面の「組む」が、この節を写して使う
      'data-section': section.plugin,
      'data-title': section.title,
      'data-group': section.group,
    },
    h(
      Stack,
      { gap: 'm' },
      h(
        Heading,
        { level: 2 },
        section.icon === null ? null : [h(section.icon, null), ' '],
        section.title,
      ),
      section.lead === '' ? null : h(Muted, null, section.lead),
      section.failed
        ? h(Notice, {
            tone: 'warning',
            title: '取れなかった',
            children: '集めている途中で落ちた。訳は、作ったときのログにある。',
          })
        : panelsOf(section.panels, period),
    ),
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

/** まとめのページでは、リポジトリごとに分ける。変わった数字の無いリポジトリは、rest にまとめる */
export function byRepo(page: Page, all: readonly Page[]) {
  const names = page.repo === null ? all.flatMap(({ repo }) => repo ?? []) : [];
  const groups = names.map((repo) => ({
    repo,
    findings: page.findings.filter((finding) => finding.repo === repo),
  }));
  const quiet = groups.filter(({ findings }) => findings.length === 0).map(({ repo }) => repo);
  return {
    groups: groups.filter(({ findings }) => findings.length > 0),
    rest:
      quiet.length === 0
        ? ''
        : `${quiet.join('、')} には、大きく変わった数字が無いか、比べるだけの数が無い。`,
  };
}

export const titleOf = (page: Page, all: readonly Page[]): string =>
  page.repo === null ? `${all.length} つのリポジトリの開発レポート` : `${page.repo} の開発レポート`;

/** まとめのページの表の読み方 */
export const readingOf = (page: Page): string =>
  page.repo === null
    ? `表の「33.3（3）」は、数えた数が 3 しか無い 33.3。数えた数が ${ENOUGH} に届かないものに付く。1 つの違いで大きく動く。`
    : '';

export const MARK: Record<Finding['tone'], string> = {
  good: '良くなった',
  bad: '悪くなった',
  neutral: '目立つ',
  thin: '数が足りない',
};

const TONE = { good: 'success', bad: 'danger', neutral: 'neutral', thin: 'neutral' } as const;

/** 変わった所の一覧。言った節が分かれば、そこへのリンクを付ける */
const listOf = (
  findings: readonly Finding[],
  placeOf: (finding: Finding) => Place | null,
): ComponentChild =>
  h(List<{ id: string; finding: Finding }>, {
    label: '変わった所',
    items: findings.map((finding, i) => ({ id: String(i), finding })),
    children: ({ finding }) => {
      const place = placeOf(finding);
      return [
        h(Badge, { tone: TONE[finding.tone], children: MARK[finding.tone] }),
        h(
          'span',
          null,
          finding.text,
          ' ',
          place === null ? null : h(Link, { href: place.href }, place.title),
        ),
      ];
    },
  });
type Place = { href: string; title: string };

/** 変わった所を言ったプラグインの節を、sections から探す */
const placeIn =
  (sections: readonly Section[], file = '') =>
  ({ plugin }: Finding): Place | null => {
    const found = sections.find((section) => section.plugin === plugin);
    return found === undefined
      ? null
      : { href: `${file}#${anchorOf(found.plugin)}`, title: found.title };
  };

function findingsOf(page: Page, all: readonly Page[], links: Links): ComponentChild {
  const { groups, rest } = byRepo(page, all);
  let body: ComponentChild = listOf(page.findings, placeIn(page.sections));
  if (page.findings.length === 0) body = h(Muted, null, '大きく変わった数字は無い。');
  else if (page.repo === null)
    body = [
      ...groups.flatMap(({ repo, findings }) => {
        const file = links.repos.find(({ name }) => name === repo)?.href;
        const own =
          file === undefined ? [] : (all.find((other) => other.repo === repo)?.sections ?? []);
        return [h(Heading, { level: 3 }, repo), listOf(findings, placeIn(own, file))];
      }),
      rest === '' ? null : h(Muted, null, rest),
    ];
  return h(
    Stack,
    { gap: 'm' },
    h(Heading, { level: 2 }, '変わった所'),
    h(
      Muted,
      null,
      '直近と、その前の同じ長さの期間を、決まった規則で比べたもの。目標を決めていれば、越えているものも入る。原因までは言っていない。',
    ),
    body,
  );
}

/** repos は、リポジトリが 2 つ以上のときの、全部のページ */
export type Links = { home: string; repos: readonly { name: string; href: string }[] };

export async function html(report: Report, page: Page, links: Links): Promise<string> {
  const { period } = report;
  const title = titleOf(page, report.pages);
  const lead = `${stamp(period.now, period.tz)} 時点。「直近」は ${period.label}。グラフの 1 本は${period.bucketLabel}。${readingOf(page)}`;
  const body = h(
    UiProvider,
    { locale: 'ja-JP', theme: 'system', words: { ja } },
    h('div', { id: 'tip' }),
    h(AppLayout, {
      title: page.repo?.split('/')[1] ?? 'まとめ',
      width: 'l',
      ...(page.repo === null || links.repos.length === 0
        ? {}
        : { back: { href: links.home, label: 'まとめ' } }),
      // 画面の「全部」が、この中身を移して見せる
      children: h(
        'div',
        { class: 'whole' },
        h(
          Stack,
          { gap: 'xl' },
          h(
            Stack,
            { gap: 's' },
            h(Heading, { level: 1 }, title),
            h(Muted, null, lead),
            page.repo === null
              ? h(
                  'nav',
                  { 'aria-label': 'リポジトリ' },
                  h(
                    Stack,
                    { row: true, gap: 'l' },
                    links.repos.map(({ name, href }) => h(Link, { href }, name)),
                  ),
                )
              : null,
          ),
          findingsOf(page, report.pages, links),
          contentsOf(page.sections),
          page.sections.map((section) => sectionOf(section, period)),
          page.notes.length === 0
            ? null
            : h(Notice, {
                tone: 'info',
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
  const css = await readFile(fileURLToPath(import.meta.resolve('@soroe/ui/styles.css')), 'utf8');
  return `<!DOCTYPE html>
<html lang="ja" data-soroe-theme="system"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${escape(title)}</title>
<link rel="stylesheet" href="${FONTS}">
<style>${css}</style><style>${PAGE_CSS}${style}</style>${screen === null ? '' : `<script>${BOOT_JS}</script>`}</head>
<body>${screen === null ? '' : '<div id="app"></div>'}<div id="report">${renderToString(body)}</div><script>${TIP_JS}</script>${
    screen === null
      ? ''
      : `<script type="application/json" id="screen">${json({ ...screen, links })}</script><script type="module">${script}</script>`
  }</body></html>
`;
}
