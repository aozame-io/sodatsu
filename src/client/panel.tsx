/** ボードに置くパネルの中身。 */
import { BarList, Sparkline } from '@najimu/charts/preact';
import { Link, List, Muted, Stack, Stat } from '@najimu/ui/preact';
import { useLayoutEffect, useMemo, useRef } from 'preact/hooks';

import type { Filter } from '../bi/query.ts';
import { ENOUGH } from '../findings.ts';
import { compare, compareAll } from '../view/compare.ts';
import { countIn } from '../view/count.ts';
import { eventsFor } from '../view/events.ts';
import { rowsIn } from '../view/merge.ts';
import { metricOf, type MetricId, put, show, titleOf as nameOf } from '../view/metrics.ts';
import { narrowScreen, splitFor } from '../view/narrow.ts';
import { chartOf, reposOf, isMetric, pluginOf } from '../view/panelIds.ts';
import { termOf } from '../view/term.ts';
import type { PanelId, PanelPlace } from '../view/view.ts';
import { AppContext, useApp, useRepoName } from './context.ts';
import { DataPanel } from './dataPanel.tsx';
import { Missed } from './missed.tsx';
import { byDays } from './paceWords.ts';
import { HalfBars, PullList, ToneBadge } from './parts.tsx';
import { copyOf } from './sections.ts';
import { TextPanel } from './textPanel.tsx';

function MetricPanel({ id }: { id: MetricId }) {
  const { screen, view, term } = useApp();
  const { metric, last, prev, finding } = compare(screen, metricOf(id), term, view.limits);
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
    <Stack gap="m">
      <Stat
        label={term.name}
        value={put(metric, last.value)}
        change={prev.value === null ? 'その前は数字が無い' : `その前は ${put(metric, prev.value)}`}
        {...(same || last.value === null || prev.value === null
          ? {}
          : { trend: last.value > prev.value ? 'up' : 'down' })}
        tone={tone}
        hint={
          met === null || goal === undefined
            ? `数えたのは ${show(last.count)}${metric.counter}`
            : `目標 ${put(metric, goal)}${met ? 'に届いている' : metric.better === 'down' ? 'を越えている' : 'に届いていない'}`
        }
      />
      <Sparkline
        area
        className="wide"
        label={`${nameOf(metric, screen.branch)}の動き`}
        values={(screen.numbers[term.key]?.[id].bars ?? []).map(({ value }) => value)}
      />
    </Stack>
  );
}

/** 同じ数字を、リポジトリごとに並べる。全体は、元の PR と CI を合わせて数え直したもの */
function Repos({ id }: { id: MetricId }) {
  const { screen, view, term, links } = useApp();
  const short = useRepoName();
  const metric = metricOf(id);
  const rows = [
    ...screen.members.map((member) => ({
      name: short(member.repo),
      href: links.repos.find(({ name }) => name === member.repo)?.href,
      ...compare(member, metric, term, view.limits),
    })),
    { name: '全体', href: undefined, ...compare(screen, metric, term, view.limits) },
  ];
  // 本数の全体は足した数なので、ほかと同じ物差しに乗せると、棒がみんな短くなる
  const total = id === 'merged';
  const shown = total ? rows.slice(0, -1) : rows;
  const max =
    metric.kind === 'percent' ? 100 : Math.max(1, ...shown.map(({ last }) => last.value ?? 0));
  const all = rows.at(-1);
  return (
    <Stack gap="l">
      <BarList
        label={`${nameOf(metric, screen.branch)}を、リポジトリごとに`}
        max={max}
        format={(value) => put(metric, value)}
        items={shown.map(({ name, href, last, prev, finding }) => ({
          value: last.value,
          label: href === undefined ? <strong>{name}</strong> : <Link href={href}>{name}</Link>,
          note: (
            <>
              {finding === null || finding.tone === 'thin' ? null : (
                <ToneBadge tone={finding.tone} />
              )}{' '}
              その前は {put(metric, prev.value)}
              {total || last.count === 0 || last.count >= ENOUGH
                ? ''
                : `。数えたのは ${last.count}${metric.counter}だけ`}
            </>
          ),
        }))}
      />
      {total && all !== undefined ? (
        <div class="item">
          <strong>{all.name}</strong>
          <Stack row gap="s">
            {all.finding === null || all.finding.tone === 'thin' ? null : (
              <ToneBadge tone={all.finding.tone} />
            )}
            <span class="digits">{put(metric, all.last.value)}</span>
            <Muted>その前は {put(metric, all.prev.value)}</Muted>
          </Stack>
        </div>
      ) : null}
    </Stack>
  );
}

function Changes() {
  const { screen, view, term } = useApp();
  const short = useRepoName();
  const moved = (screen.repo === null ? screen.members : [screen]).flatMap((from) =>
    compareAll(from, term, view.limits)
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
              {put(metric, prev.value)} → {put(metric, last.value)}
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
      <BarList
        label="種類ごとの、一発で通った割合"
        items={groups.map(({ name, value }) => ({ label: name, value }))}
        max={100}
        format={(value) => `${show(value)}%`}
      />
      <Muted>全期間。{ENOUGH}本以上ある種類だけ</Muted>
    </Stack>
  );
}

/** レポートの節の写し。境目を変えても、この中の数字は変わらない */
function Section({ plugin }: { plugin: string }) {
  const { screen, term } = useApp();
  const hours = term.hours ?? screen.choices.hours;
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => box.current?.replaceChildren(...copyOf(plugin, hours)), [plugin, hours]);
  return (
    <Stack gap="s">
      <div ref={box} />
      {term.hours === null ? <Muted>{byDays(hours)}</Muted> : null}
    </Stack>
  );
}

function Body({ id }: { id: PanelId }) {
  const { screen, term } = useApp();
  const { rows } = screen;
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
  return <PullList items={metricOf('firstPass').pulls(rows, term.last)} />;
}

/** このパネルだけの期間とリポジトリがあれば、それで数えたものとして中身を出す */
export function Panel({
  panel,
  filters,
  onNarrow,
}: {
  panel: PanelPlace;
  filters: readonly Filter[];
  onNarrow?: (filters: Filter[]) => void;
}) {
  const { id, hours, repo, query, text } = panel;
  const app = useApp();
  const { screen, term } = app;
  const { works, misses } = useMemo(
    () => splitFor(id, screen, query === undefined && text === undefined ? filters : []),
    [id, screen, query, text, filters],
  );
  const scoped = useMemo(() => {
    if (hours === undefined && repo === undefined && works.length === 0) return app;
    const own = hours === undefined ? term : termOf(screen.now, hours);
    const all = works.length === 0 ? countIn(screen, own) : narrowScreen(screen, works, own);
    if (repo === undefined) return { ...app, screen: all, term: own };
    const member = all.members.find((one) => one.repo === repo);
    const rows = all.rows === null ? null : rowsIn(all.rows, repo);
    return member === undefined
      ? null
      : {
          ...app,
          screen: {
            ...member,
            rows,
            tables: all.tables,
            events: eventsFor(all.events ?? [], repo),
          },
          term: own,
        };
  }, [app, screen, term, hours, repo, works]);
  if (scoped === null)
    return (
      <Muted>
        {screen.members.some((one) => one.repo === repo)
          ? `いまの絞り込みに、「${repo ?? ''}」は入っていない`
          : `「${repo ?? ''}」は、いまのレポートに無い`}
      </Muted>
    );
  return (
    <AppContext.Provider value={scoped}>
      <Missed filters={misses} />
      {text === undefined ? null : <TextPanel text={text} />}
      {query === undefined ? null : (
        <DataPanel query={query} panel={panel} filters={filters} onNarrow={onNarrow} />
      )}
      {text === undefined && query === undefined ? <Body id={id} /> : null}
    </AppContext.Provider>
  );
}
