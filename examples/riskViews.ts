/** 点の散布図と、次に見る PR の一覧。 */
import { ScatterChart } from '@najimu/charts/preact';
import { type ComponentChild, h } from 'preact';

import { type Scored, type RiskOptions, type Open, type Band, inOrder, holdOf } from './risk.ts';

/** 横が今から何日前か、縦が点。既定ブランチが落ちた PR は、色と形（輪）で分ける */
export function dots(
  prs: readonly Scored[],
  { high, middle }: RiskOptions,
  branch: string,
  now: number,
): ComponentChild {
  const known = prs.flatMap((pr) => (pr.merged === null ? [] : [{ ...pr, merged: pr.merged }]));
  if (known.length === 0) return h('p', null, '点の付いた、マージ済みの PR がまだ無い');
  return h(ScatterChart, {
    label: 'PR ごとの点と、マージした時期',
    data: known.map((pr) => ({
      id: String(pr.number),
      name: `#${pr.number} ${pr.title}`,
      days: (pr.merged - now) / 86_400_000,
      score: pr.score,
      result: pr.brokeMain === true ? 'broke' : 'passed',
    })),
    name: 'name',
    nameLabel: 'PR',
    x: {
      key: 'days',
      label: 'マージした時期',
      max: 0,
      format: (days) => (days === 0 ? '今' : `${Math.round(-days * 10) / 10}日前`),
    },
    y: { key: 'score', label: '点', min: 0, max: 1, format: { maximumFractionDigits: 2 } },
    group: 'result',
    groupLabel: '結果',
    series: [
      { key: 'passed', label: `${branch} の CI が通った・結果なし`, shape: 'dot' },
      {
        key: 'broke',
        label: `${branch} の CI が落ちた`,
        color: 'var(--najimu-danger)',
        shape: 'ring',
      },
    ],
    marks: [
      { value: middle, label: `中 ${middle}` },
      { value: high, label: `高 ${high}` },
    ],
  });
}

const waited = (from: number, now: number): string => {
  const hours = (now - from) / 3_600_000;
  return hours < 1
    ? '1 時間以内'
    : hours < 48
      ? `${Math.floor(hours)} 時間前から`
      : `${Math.floor(hours / 24)} 日前から`;
};

const link = (pr: Open): ComponentChild => h('a', { href: pr.url }, `#${pr.number} ${pr.title}`);

export function next(
  all: readonly Open[],
  bandOf: (score: number) => Band,
  now: number,
): ComponentChild {
  const open = inOrder(all);
  const facts = (pr: Open): string =>
    [
      `${pr.lines.toLocaleString('ja-JP')} 行`,
      waited(pr.created, now),
      ...(pr.ci === '結果なし' ? ['CI の結果なし'] : []),
      ...(pr.stale ? ['点を付けた後に push がある'] : []),
    ].join('、');
  const mark = (pr: Open): string =>
    pr.score === null ? '' : `${bandOf(pr.score)} ${pr.score.toFixed(2)} `;
  const ready = open.filter((pr) => holdOf(pr) === null);
  const held = open.filter((pr) => holdOf(pr) !== null);
  return h(
    'div',
    null,
    ready.length === 0
      ? h('p', null, 'いま見られる PR は無い')
      : h(
          'ol',
          { class: 'findings' },
          ready.map((pr) =>
            h(
              'li',
              { style: 'margin-block-end:var(--najimu-space-s)' },
              h('strong', null, mark(pr)),
              link(pr),
              `（${facts(pr)}）`,
              pr.look === '' ? null : h('div', null, `見てほしいこと: ${pr.look}`),
            ),
          ),
        ),
    held.length === 0
      ? null
      : [
          h('p', null, h('strong', null, 'まだ見なくてよいか、点が無い PR')),
          h(
            'ul',
            { class: 'findings' },
            held.map((pr) =>
              h('li', null, `${holdOf(pr)}: ${mark(pr)}`, link(pr), `（${facts(pr)}）`),
            ),
          ),
        ],
  );
}
