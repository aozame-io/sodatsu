/** 見せ方が一緒に使う部品。 */
import { BarChart, BarList } from '@najimu/charts/preact';
import {
  Badge,
  Button,
  Drawer,
  Link,
  List,
  Muted,
  SegmentedControl,
  Select,
  Stack,
} from '@najimu/ui/preact';
import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';

import type { Finding } from '../plugin.ts';
import { rowsIn } from '../view/merge.ts';
import {
  clock,
  date,
  dayOf,
  fell,
  long,
  type Metric,
  minutesPer,
  put,
  show,
  spanName,
  titleOf,
} from '../view/metrics.ts';
import type { PullRow } from '../view/rows.ts';
import { useApp, AppContext, useRepoName, useRows } from './context.ts';
import { DRAWER } from './drawers.ts';
import { TONES } from './tones.ts';

/** まとめのページで、1 つのリポジトリの行だけに絞れるようにする */
export function RepoFilter({ children }: { children: ComponentChildren }) {
  const app = useApp();
  const [repo, setRepo] = useState('');
  const { screen, links } = app;
  if (screen.repo !== null || screen.rows === null) return <>{children}</>;
  const rows = repo === '' ? screen.rows : rowsIn(screen.rows, repo);
  const branch = screen.members.find((one) => one.repo === repo)?.branch ?? rows.branch;
  return (
    <Stack gap="l">
      <Select
        aria-label="リポジトリで絞る"
        value={repo}
        onChange={(e) => setRepo(e.currentTarget.value)}
      >
        <option value="">どのリポジトリも</option>
        {links.repos.map(({ name }) => (
          <option key={name} value={name}>
            {name}
          </option>
        ))}
      </Select>
      <AppContext.Provider
        // oxlint-disable-next-line react/jsx-no-constructed-context-values -- 絞ったときだけ描き直す所なので、作り直しても困らない
        value={{ ...app, screen: { ...screen, branch, rows: { ...rows, branch } } }}
      >
        <div key={repo}>{children}</div>
      </AppContext.Provider>
    </Stack>
  );
}

/** 「直近」の長さを選ぶ */
export function SpanPicker() {
  const { screen, view, saveView } = useApp();
  return (
    <Stack row>
      <SegmentedControl
        label="直近の長さ"
        items={screen.choices.windows.map((hours) => ({
          id: String(hours),
          title: spanName(hours),
        }))}
        value={String(view.hours)}
        onChange={(hours) => saveView({ ...view, hours: Number(hours) })}
      />
    </Stack>
  );
}

export function ToneBadge({ tone }: { tone: Finding['tone'] }) {
  return <Badge tone={TONES[tone].tone}>{TONES[tone].text}</Badge>;
}

/** 直近と、その前の動き */
export function HalfBars({ metric, height = 120 }: { metric: Metric; height?: number }) {
  const { screen, view } = useApp();
  const { tz, now } = screen;
  const bars = screen.numbers[view.hours]?.[metric.id].bars ?? [];
  const goal = view.goals[metric.id];
  // 目盛りが 1 時間、2 時間や 1 日、2 日と切りよく並ぶように、大きさに合う単位で渡す
  const minutes = minutesPer(metric);
  const most = Math.max(goal ?? 0, ...bars.map(({ value }) => value ?? 0)) * (minutes ?? 0);
  const step = most >= 4 * 1440 ? 1440 : most >= 120 ? 60 : 1;
  const scale = minutes === null ? 1 : minutes / step;
  const text = (value: number): string => put(metric, value / scale);
  // 1 日ずつの棒なら、時刻はどれも同じ
  const daily = new Set(bars.map((bar) => clock(bar.from, tz))).size === 1;
  const time = (at: number): string => {
    if (daily) return date(at, tz);
    return dayOf(at, tz) === dayOf(now, tz) ? clock(at, tz) : `${date(at, tz)} ${clock(at, tz)}`;
  };
  const title = titleOf(metric, screen.branch);
  const [before, recent] = ['var(--najimu-input-border)', 'var(--najimu-accent)'] as const;
  return (
    <BarChart
      label={`${title}の動き`}
      data={bars.map((bar, i) => ({
        from: time(bar.from),
        value: bar.value === null ? null : bar.value * scale,
        // 本数のグラフでは、同じ数を 2 回言うことになる
        ...(metric.id === 'merged' ? {} : { of: `${bar.count}${metric.counter}から` }),
        color: i < bars.length / 2 ? before : recent,
      }))}
      x="from"
      xLabel="ここから"
      series={[
        {
          key: 'value',
          label: title,
          note: 'of',
          rowColor: 'color',
          rowColors: [
            { color: before, label: `その前の${spanName(view.hours)}` },
            { color: recent, label: `直近${spanName(view.hours)}` },
          ],
        },
      ]}
      format={text}
      marks={
        goal === undefined ? [] : [{ value: goal * scale, label: `目標 ${put(metric, goal)}` }]
      }
      height={height}
      // 数字は、乗せるか触れると出る。表は、読み上げにはいつも渡る
      table={false}
    />
  );
}

/** 押すと、画面の中で PR の一生が開く。新しいタブで開けば GitHub へ行く */
export function PullLink({ pull }: { pull: PullRow }) {
  const { openPull } = useApp();
  return (
    <Link
      href={`https://github.com/${pull.repo}/pull/${pull.number}`}
      onClick={(e: MouseEvent) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey) return;
        e.preventDefault();
        openPull(pull);
      }}
    >
      {pull.title}
    </Link>
  );
}

export function PullList({
  items,
  max = 3,
}: {
  items: readonly { pull: PullRow; note: string }[];
  max?: number;
}) {
  const [shown, setShown] = useState(max);
  const nameOf = useRepoName();
  return (
    <div>
      <List
        label="PR"
        items={items.slice(0, shown).map((item) => ({ id: String(item.pull.id), ...item }))}
      >
        {({ pull, note }) => (
          <div class="item">
            <PullLink pull={pull} />
            <Muted>{[nameOf(pull.repo), note].filter(Boolean).join('・')}</Muted>
          </div>
        )}
      </List>
      {items.length > shown ? (
        <Button emphasis="quiet" onClick={() => setShown(shown + 10)}>
          もっと見る（あと {items.length - shown} 本）
        </Button>
      ) : null}
    </div>
  );
}

/** PR 1 本の一生 */
export function PullDrawer({ pull }: { pull: PullRow | null }) {
  const rows = useRows();
  const nameOf = useRepoName();
  const steps =
    pull === null
      ? []
      : [
          ...(pull.firstCommit === null
            ? []
            : [{ name: '書く', minutes: (pull.created - pull.firstCommit) / 60_000 }]),
          { name: 'マージ待ち', minutes: pull.wait },
          ...(pull.released === null
            ? []
            : [{ name: 'リリース待ち', minutes: (pull.released - pull.merged) / 60_000 }]),
        ];
  const runs = rows.pullRuns.filter((run) => run.pull === pull?.id);
  return (
    <Drawer id={DRAWER} side="bottom" title={pull?.title ?? ''} closeLabel="閉じる">
      {pull === null ? null : (
        <Stack gap="xl">
          <Stack row gap="s">
            {nameOf(pull.repo) === '' ? null : <Badge>{nameOf(pull.repo)}</Badge>}
            <Badge>{pull.viewpoint}</Badge>
            <Badge>
              {show(pull.lines)}行・{pull.files}ファイル
            </Badge>
            {pull.firstPass === null ? null : (
              <Badge tone={pull.firstPass ? 'success' : 'danger'}>
                {pull.firstPass ? '一発で通った' : fell(pull, rows.branch)}
              </Badge>
            )}
          </Stack>
          <Stack gap="m">
            <BarList
              label="かかった時間"
              items={steps.map(({ name, minutes }) => ({ label: name, value: minutes }))}
              format={long}
            />
            {pull.released === null ? <Muted>まだリリースに入っていない</Muted> : null}
          </Stack>
          {runs.length === 0 ? null : (
            <p>
              PR の CI は {runs.length} 回:{' '}
              {runs.map((run) => `${run.ok ? '通った' : '落ちた'} ${long(run.minutes)}`).join('、')}
            </p>
          )}
          <Link
            href={`https://github.com/${pull.repo}/pull/${pull.number}`}
            target="_blank"
            rel="noopener"
          >
            GitHub で #{pull.number} を開く
          </Link>
        </Stack>
      )}
    </Drawer>
  );
}
