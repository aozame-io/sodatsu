/** 見せ方が一緒に使う部品。 */
import { Badge, Button, Drawer, Link, List, Meter, Muted, Stack } from '@soroe/ui/preact';
import { createContext } from 'preact';
import { useContext, useState } from 'preact/hooks';

import type { Finding } from '../plugin.ts';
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

export type App = {
  screen: Screen;
  view: View;
  setView: (view: View) => void;
  openPull: (pull: PullRow) => void;
};
export const AppContext = createContext<App>(null as unknown as App);
export const useApp = (): App => useContext(AppContext);
/** PR を 1 本ずつ見せる画面で使う。公開向けのレポートでは、その画面を選べない */
export function useRows(): Rows {
  const { rows } = useApp().screen;
  if (rows === null) throw new Error('公開向けのレポートには、PR が 1 本ずつは入っていない');
  return rows;
}

const TONES = {
  bad: { tone: 'danger', text: '悪くなった' },
  good: { tone: 'success', text: '良くなった' },
  neutral: { tone: 'neutral', text: '変わった' },
  thin: { tone: 'neutral', text: '数が足りない' },
} as const;
export const ToneBadge = ({ tone }: { tone: Finding['tone'] }) => (
  <Badge tone={TONES[tone].tone}>{TONES[tone].text}</Badge>
);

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
            onPointerEnter={(e) => e.pointerType === 'mouse' && setPicked(i)}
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
  const { screen, openPull } = useApp();
  return (
    <Link
      href={`https://github.com/${screen.repo}/pull/${pull.number}`}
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

export function PullList({ items, max = 3 }: { items: readonly { pull: PullRow; note: string }[]; max?: number }) {
  const [shown, setShown] = useState(max);
  return (
    <div>
      <List label="PR" items={items.slice(0, shown).map((item) => ({ id: String(item.pull.number), ...item }))}>
        {({ pull, note }) => (
          <div class="item">
            <PullLink pull={pull} />
            <Muted>{note}</Muted>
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
  (document.getElementById(DRAWER) as HTMLDialogElement | null)?.showModal();

/** PR 1 本の一生 */
export function PullDrawer({ pull }: { pull: PullRow | null }) {
  const rows = useRows();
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
  const runs = rows.pullRuns.filter((run) => run.pull === pull?.number);
  return (
    <Drawer id={DRAWER} side="bottom" title={pull?.title ?? ''} closeLabel="閉じる">
      {pull === null ? null : (
        <Stack gap="xl">
          <Stack row gap="s">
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
          <Link href={`https://github.com/${rows.repo}/pull/${pull.number}`} target="_blank" rel="noopener">
            GitHub で #{pull.number} を開く
          </Link>
        </Stack>
      )}
    </Drawer>
  );
}
