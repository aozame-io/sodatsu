/** ボードに置くパネルの中身。 */
import { Link, List, Meter, Muted, Stack, Stat } from '@soroe/ui/preact';
import { useLayoutEffect, useRef } from 'preact/hooks';

import { ENOUGH } from '../findings.ts';
import { compare, compareAll } from '../view/compare.ts';
import {
  metricOf,
  type MetricId,
  show,
  spanName,
  spans,
  titleOf as nameOf,
} from '../view/metrics.ts';
import type { PanelId } from '../view/view.ts';
import { useApp, useRepoName } from './context.ts';
import { chartOf, reposOf, isMetric, pluginOf } from './panelNames.tsx';
import { HalfBars, PullList, ToneBadge } from './parts.tsx';
import { copyOf } from './sections.ts';

function MetricPanel({ id }: { id: MetricId }) {
  const { screen, view } = useApp();
  const { metric, last, prev, finding } = compare(screen, metricOf(id), view.hours, view.limits);
  const goal = view.goals[id];
  const tone =
    finding?.tone === 'bad' ? 'danger' : finding?.tone === 'good' ? 'success' : 'neutral';
  const same = last.value === prev.value;
  const met =
    goal === undefined || last.value === null
      ? null
      : metric.better === 'down'
        ? last.value <= goal
        : last.value >= goal;
  return (
    <Stat
      label={nameOf(metric, screen.branch)}
      value={last.value === null ? '—' : `${show(last.value)}${metric.unit}`}
      change={
        prev.value === null ? 'その前は数字が無い' : `その前は ${show(prev.value)}${metric.unit}`
      }
      {...(same || last.value === null || prev.value === null
        ? {}
        : { trend: last.value > prev.value ? 'up' : 'down' })}
      tone={tone}
      hint={
        met === null || goal === undefined
          ? `直近${spanName(view.hours)}の ${show(last.count)}${metric.counter}`
          : `目標 ${show(goal)}${metric.unit}${met ? 'に届いている' : metric.better === 'down' ? 'を越えている' : 'に届いていない'}`
      }
    />
  );
}

/** 同じ数字を、リポジトリごとに並べる。全体は、元の PR と CI を合わせて数え直したもの */
function Repos({ id }: { id: MetricId }) {
  const { screen, view, links } = useApp();
  const short = useRepoName();
  const metric = metricOf(id);
  const rows = [
    ...screen.members.map((member) => ({
      name: short(member.repo),
      href: links.repos.find(({ name }) => name === member.repo)?.href,
      ...compare(member, metric, view.hours, view.limits),
    })),
    { name: '全体', href: undefined, ...compare(screen, metric, view.hours, view.limits) },
  ];
  // 本数の全体は足した数なので、ほかと同じ物差しに乗せると、棒がみんな短くなる
  const total = id === 'merged';
  const shown = total ? rows.slice(0, -1) : rows;
  const max =
    metric.kind === 'percent' ? 100 : Math.max(1, ...shown.map(({ last }) => last.value ?? 0));
  const put = (value: number | null): string =>
    value === null ? '—' : `${show(value)}${metric.unit}`;
  // 字の幅が違うと棒の長さもずれて比べられないので、いちばん長い字にそろえる
  const wide = Math.max(
    ...shown.map(({ last }) =>
      // oxlint-disable-next-line typescript/no-misused-spread -- 数字と単位だけの短い字なので、組み合わせる絵文字などは無い
      [...put(last.value)].reduce((sum, c) => sum + (c > 'ÿ' ? 1 : 0.65), 0),
    ),
  );
  return (
    <div class="versus" style={{ '--versus-text': `${wide}em` }}>
      {rows.map(({ name, href, last, prev, finding }) => (
        <div key={name}>
          <div class="item">
            {href === undefined ? <strong>{name}</strong> : <Link href={href}>{name}</Link>}
            <Stack row gap="s">
              {finding === null || finding.tone === 'thin' ? null : (
                <ToneBadge tone={finding.tone} />
              )}
              {total && href === undefined ? <span class="digits">{put(last.value)}</span> : null}
              <Muted>その前は {put(prev.value)}</Muted>
            </Stack>
          </div>
          {total && href === undefined ? null : (
            <Meter label={name} value={last.value ?? 0} max={max} text={put(last.value)} />
          )}
          {id === 'merged' || last.count === 0 || last.count >= ENOUGH ? null : (
            <Muted>
              数えたのは {last.count}
              {metric.counter}だけ
            </Muted>
          )}
        </div>
      ))}
    </div>
  );
}

function Changes() {
  const { screen, view } = useApp();
  const short = useRepoName();
  const moved = (screen.repo === null ? screen.members : [screen]).flatMap((from) =>
    compareAll(from, view.hours, view.limits)
      .filter(({ finding }) => finding !== null && finding.tone !== 'thin')
      .map((item) => ({
        ...item,
        id: `${from.repo} ${item.metric.id}`,
        repo: short(from.repo ?? ''),
        branch: from.branch,
      })),
  );
  if (moved.length === 0) return <Muted>大きく変わった数字は無い</Muted>;
  return (
    <List label="変わった所" items={moved}>
      {({ metric, finding, last, prev, repo, branch }) => (
        <div class="item">
          <span>
            {repo === '' ? null : <Muted>{repo}</Muted>} {nameOf(metric, branch)}
          </span>
          <Stack row gap="m">
            <span class="digits">
              {show(prev.value ?? 0)} → {show(last.value ?? 0)}
              {metric.unit}
            </span>
            {finding === null ? null : <ToneBadge tone={finding.tone} />}
          </Stack>
        </div>
      )}
    </List>
  );
}

function Viewpoints() {
  const groups = useApp().screen.viewpoints.filter(({ count }) => count >= ENOUGH);
  return (
    <Stack gap="s">
      {groups.map(({ name, value }) => (
        <div key={name}>
          <span>{name}</span>
          <Meter label={name} value={value ?? 0} max={100} text={`${show(value ?? 0)}%`} />
        </div>
      ))}
      <Muted>全期間。{ENOUGH}本以上ある種類だけ</Muted>
    </Stack>
  );
}

/** レポートの節を、そのまま写す。期間や境目を変えても、この中の数字は変わらない */
function Section({ plugin }: { plugin: string }) {
  const { screen } = useApp();
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => box.current?.replaceChildren(...copyOf(plugin)), [plugin]);
  return (
    <Stack gap="s">
      <div ref={box} />
      <Muted>直近は{spanName(screen.choices.hours)}。上で選んだ長さは効かない</Muted>
    </Stack>
  );
}

export function Panel({ id }: { id: PanelId }) {
  const { screen, view } = useApp();
  const { rows, now } = screen;
  const chart = chartOf(id);
  if (chart !== null) return <HalfBars metric={metricOf(chart)} />;
  const repos = reposOf(id);
  if (repos !== null) return <Repos id={repos} />;
  if (isMetric(id)) return <MetricPanel id={id} />;
  if (id === 'changes') return <Changes />;
  if (id === 'viewpoints') return <Viewpoints />;
  const plugin = pluginOf(id);
  if (plugin !== null) return <Section plugin={plugin} />;
  if (rows === null) return null;
  return <PullList items={metricOf('firstPass').pulls(rows, spans(now, view.hours).last)} />;
}
