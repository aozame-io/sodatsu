/** 見せ方が一緒に使う部品。 */
import { Badge, Button, Drawer, Link, List, Meter, Muted, Select, Stack } from '@soroe/ui/preact';
import { type ComponentChildren, createContext } from 'preact';
import { useContext, useState } from 'preact/hooks';

import type { Finding } from '../plugin.ts';
import { rowsIn } from '../view/merge.ts';
import {
  clock,
  date,
  dayOf,
  fell,
  long,
  type Metric,
  show,
  spanName,
  titleOf,
} from '../view/metrics.ts';
import type { PullRow, Rows } from '../view/rows.ts';
import type { Screen } from '../view/screen.ts';
import type { View } from '../view/view.ts';

export type Links = { home: string; repos: readonly { name: string; href: string }[] };
export type App = {
  screen: Screen;
  /** ほかのリポジトリのページ。リポジトリが 1 つなら空 */
  links: Links;
  view: View;
  /** 見せ方を変えて、この端末に残す */
  saveView: (view: View) => void;
  openPull: (pull: PullRow) => void;
};
export const AppContext = createContext<App | null>(null);
export function useApp(): App {
  const app = useContext(AppContext);
  if (app === null) throw new Error('AppContext の外では使えない');
  return app;
}
/** PR を 1 本ずつ見せる画面で使う。公開向けのレポートでは、その画面を選べない */
export function useRows(): Rows {
  const { rows } = useApp().screen;
  if (rows === null) throw new Error('公開向けのレポートには、PR が 1 本ずつは入っていない');
  return rows;
}

const last = (name: string): string => name.split('/')[1] ?? name;
/** リポジトリの短い名前。持ち主だけが違うものがあれば、全部を出す */
export function shortName(repo: string, all: readonly { name: string }[]): string {
  return all.filter(({ name }) => last(name) === last(repo)).length > 1 ? repo : last(repo);
}
/** まとめのページでだけ、どのリポジトリのものかを言う */
export function useRepoName(): (repo: string) => string {
  const { screen, links } = useApp();
  return (repo) => (screen.repo === null ? shortName(repo, links.repos) : '');
}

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

const TONES = {
  bad: { tone: 'danger', text: '悪くなった' },
  good: { tone: 'success', text: '良くなった' },
  neutral: { tone: 'neutral', text: '変わった' },
  thin: { tone: 'neutral', text: '数が足りない' },
} as const;
export function ToneBadge({ tone }: { tone: Finding['tone'] }) {
  return <Badge tone={TONES[tone].tone}>{TONES[tone].text}</Badge>;
}

/** 直近と、その前。押すと、その棒の数字が下に出る */
export function HalfBars({ metric }: { metric: Metric }) {
  const { screen, view } = useApp();
  const { tz, now } = screen;
  const [picked, setPicked] = useState<number | null>(null);
  const bars = screen.numbers[view.hours]?.[metric.id].bars ?? [];
  const goal = view.goals[metric.id];
  const max = Math.max(1, goal ?? 0, ...bars.map(({ value }) => value ?? 0)) * 1.08;
  const time = (at: number, from: number): string =>
    `${dayOf(at, tz) === dayOf(from, tz) ? '' : `${date(at, tz)} `}${clock(at, tz)}`;
  const words = (i: number): string => {
    const bar = bars[i];
    if (bar === undefined) return '';
    const value = bar.value === null ? '数字が無い' : `${show(bar.value)}${metric.unit}`;
    return `${time(bar.from, now)}〜${time(bar.to, bar.from)}: ${value}（${bar.count}${metric.counter}）`;
  };
  return (
    <div class="bars">
      <div
        class="plot"
        role="group"
        aria-label={`${titleOf(metric, screen.branch)}の動き`}
        style={{ gridTemplateColumns: `repeat(${bars.length}, minmax(0, 1fr))` }}
      >
        {bars.map((bar, i) => (
          <button
            key={bar.from}
            type="button"
            class={i >= bars.length / 2 ? 'recent' : ''}
            aria-pressed={picked === i}
            aria-label={words(i)}
            onClick={() => setPicked(picked === i ? null : i)}
            onPointerEnter={(e) => {
              if (e.pointerType === 'mouse') setPicked(i);
            }}
          >
            {bar.value === null || bar.value === 0 ? null : (
              <i style={{ height: `${(bar.value / max) * 100}%` }} />
            )}
          </button>
        ))}
        {goal === undefined ? null : (
          <div class="goal" style={{ bottom: `${(goal / max) * 100}%` }}>
            <span>
              目標 {show(goal)}
              {metric.unit}
            </span>
          </div>
        )}
      </div>
      <div class="halves">
        <span>その前の{spanName(view.hours)}</span>
        <span>直近{spanName(view.hours)}</span>
      </div>
      <Muted>{picked === null ? '棒を押すと数字が出る' : words(picked)}</Muted>
    </div>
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
        <Button quiet onClick={() => setShown(shown + 10)}>
          もっと見る（あと {items.length - shown} 本）
        </Button>
      ) : null}
    </div>
  );
}

const DRAWER = 'pull-drawer';
export const showPull = (): void =>
  document.querySelector<HTMLDialogElement>(`#${DRAWER}`)?.showModal();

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
  const max = Math.max(1, ...steps.map((s) => s.minutes));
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
            {steps.map(({ name, minutes }) => (
              <div key={name}>
                <span>{name}</span>
                <Meter label={name} value={minutes} max={max} text={long(minutes)} />
              </div>
            ))}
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
