/** 点の散布図と、次に見る PR の一覧。 */
import { type ComponentChild, h } from 'preact';

import { type Scored, type RiskOptions, type Open, type Band, inOrder, holdOf } from './risk.ts';

const W = 720;
const H = 240;
const LEFT = 56;
const FLOOR = H - 26;

const y = (score: number): number => 10 + (1 - score) * (FLOOR - 10);

/** 横がマージした時刻、縦が点。既定ブランチが落ちた PR は、色と形（×）で分ける */
export function dots(
  prs: readonly Scored[],
  { high, middle }: RiskOptions,
  branch: string,
  tz: number,
): ComponentChild {
  const known = prs.flatMap((pr) => (pr.merged === null ? [] : [{ ...pr, merged: pr.merged }]));
  if (known.length === 0) return h('p', null, '点の付いた、マージ済みの PR がまだ無い');
  const from = Math.min(...known.map((pr) => pr.merged));
  const span = Math.max(1, Math.max(...known.map((pr) => pr.merged)) - from);
  const x = (at: number): number => LEFT + 10 + ((at - from) / span) * (W - LEFT - 20);
  const when = (at: number): string => {
    const iso = new Date(at + tz * 3_600_000).toISOString();
    return `${iso.slice(5, 10).replace('-', '/')} ${iso.slice(11, 16)}`;
  };
  const guide = (score: number, label: string): ComponentChild => [
    h('line', { x1: LEFT, x2: W, y1: y(score), y2: y(score), class: 'grid' }),
    h('text', { x: LEFT - 6, y: y(score) + 4, 'text-anchor': 'end' }, label),
  ];
  // 落ちた PR を後から描いて、重なっても見えるようにする
  const marks = known
    .toSorted((a, b) => Number(a.brokeMain === true) - Number(b.brokeMain === true))
    .map((pr) => {
      const [cx, cy] = [x(pr.merged), y(pr.score)];
      const broke = pr.brokeMain === true;
      const result = broke
        ? `${branch} の CI が落ちた`
        : pr.brokeMain === null
          ? '結果なし'
          : '通った';
      return h(
        'g',
        { 'data-tip': `#${pr.number} ${pr.title}: ${pr.score.toFixed(2)}、${result}` },
        broke
          ? h('path', {
              d: `M${cx - 5},${cy - 5}l10,10m0,-10l-10,10`,
              style: 'stroke:var(--soroe-danger);stroke-width:3;stroke-linecap:round',
            })
          : h('circle', {
              cx,
              cy,
              r: 4,
              style: 'fill:var(--soroe-accent);fill-opacity:.45;stroke:var(--soroe-surface)',
            }),
        h('circle', { cx, cy, r: 11, style: 'fill:transparent' }),
      );
    });
  return h(
    'div',
    { class: 'chart' },
    h(
      'p',
      null,
      h('span', { style: 'color:var(--soroe-accent)' }, '●'),
      ` ${branch} の CI が通った・結果なし　`,
      h('strong', { style: 'color:var(--soroe-danger)' }, '✕'),
      ` ${branch} の CI が落ちた`,
    ),
    h(
      'svg',
      { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': 'PR ごとの点と、マージした時刻' },
      guide(0, '0'),
      guide(middle, `中 ${middle}`),
      guide(high, `高 ${high}`),
      guide(1, '1'),
      marks,
      h('text', { x: LEFT, y: H - 6 }, when(from)),
      h('text', { x: W, y: H - 6, 'text-anchor': 'end' }, when(from + span)),
    ),
  );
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
              { style: 'margin-block-end:var(--soroe-space-s)' },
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
