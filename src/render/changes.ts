/** 「変わった所」の一覧。 */
import { Badge, Card, Heading, Link, List, Muted, Stack } from '@najimu/ui/preact';
import { type ComponentChild, h } from 'preact';

import type { Finding } from '../plugin.ts';
import type { Page, Section } from '../report.ts';
import { WATCH } from '../watch.ts';

/** 節の場所。目次と「変わった所」から飛ぶ。プラグインの名前は、ほかの id と重ならないように頭に付ける */
export const anchorOf = (plugin: string): string => `section-${plugin}`;

/** まとめのページでは、リポジトリごとに分ける。変わった数字の無いリポジトリは、rest にまとめる */
export function byRepo(page: Pick<Page, 'repo' | 'findings'>, all: readonly Page[]) {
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

export const MARK: Record<Finding['tone'], string> = {
  good: '良くなった',
  bad: '悪くなった',
  neutral: '目立つ',
  thin: '数が足りない',
};

/** 見張りは、前と比べたのではなく、決めた線を越えたもの */
export const markOf = ({ plugin, tone }: Finding): string =>
  plugin === WATCH && tone === 'bad' ? '線を越えた' : MARK[tone];

/** 悪くなったものを先に読む */
const RANK = { bad: 0, neutral: 1, good: 2, thin: 3 } as const;
export const TONE = {
  good: 'success',
  bad: 'danger',
  neutral: 'neutral',
  thin: 'neutral',
} as const;

/** 変わった所の一覧。言った節が分かれば、そこへのリンクを付ける */
const listOf = (
  findings: readonly Finding[],
  placeOf: (finding: Finding) => Place | null,
): ComponentChild =>
  h(
    Card,
    null,
    h(List<{ id: string; finding: Finding }>, {
      label: '変わった所',
      items: findings
        .toSorted((a, b) => RANK[a.tone] - RANK[b.tone])
        .map((finding, i) => ({ id: String(i), finding })),
      children: ({ finding }) => {
        const place = placeOf(finding);
        return [
          h(Badge, { tone: TONE[finding.tone], children: markOf(finding) }),
          h(
            'span',
            null,
            finding.text,
            ' ',
            place === null ? null : h(Link, { href: place.href }, place.title),
          ),
        ];
      },
    }),
  );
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

export function findingsOf(
  page: Pick<Page, 'repo' | 'findings' | 'lack' | 'sections'>,
  all: readonly Page[],
  links: Links,
): ComponentChild {
  const { groups, rest } = byRepo(page, all);
  let body: ComponentChild = listOf(page.findings, placeIn(page.sections));
  if (page.findings.length === 0) body = h(Muted, null, page.lack || '大きく変わった数字は無い。');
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
  else if (page.lack !== '') body = [h(Muted, null, page.lack), body];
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
