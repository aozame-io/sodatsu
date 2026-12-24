/** 4 つの見せ方を、同じデータで切り替える。 */
import {
  AppLayout,
  BottomNav,
  Heading,
  ja,
  NavList,
  SegmentedControl,
  Stack,
  Toasts,
  UiProvider,
} from '@soroe/ui/preact';
import { type ComponentChildren, render } from 'preact';
import { useEffect, useMemo, useState } from 'preact/hooks';

import { BoardView } from './board.tsx';
import { Digest } from './digest.tsx';
import { Explore } from './explore.tsx';
import { clock, date } from './metrics.ts';
import { AppContext, PullDrawer, showPull } from './parts.tsx';
import type { PullRow, Rows } from './rows.ts';
import { TimelineView } from './timeline.tsx';
import { readView, type View, WINDOWS } from './view.ts';

const { rows, view: initial } = JSON.parse(document.getElementById('data')?.textContent ?? '{}') as {
  rows: Rows;
  view: View;
};

const Icon = ({ children }: { children: ComponentChildren }) => (
  <svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    {children}
  </svg>
);
const PAGES = [
  { id: 'digest', title: 'めくる', lead: '変わったことを、大きい順に 1 枚ずつ', icon: <path d="M5 6h10v13H5zM9 3h10v13" /> },
  { id: 'timeline', title: 'たどる', lead: 'いつ何が入って、いつ壊れていたか', icon: <path d="M7 4v16M7 7h11M7 12h7M7 17h10" /> },
  { id: 'explore', title: 'さがす', lead: '条件で絞って、残りの PR と比べる', icon: <path d="M4 20V4M4 20h16M9 15h.01M13 10h.01M17 6h.01M15 15h.01" /> },
  { id: 'board', title: '組む', lead: '見たい数字だけを、自分で並べる', icon: <path d="M4 4h7v7H4zM14 4h6v4h-6zM14 11h6v9h-6zM4 14h7v6H4z" /> },
] as const;
type PageId = (typeof PAGES)[number]['id'];

const KEY = `sodatsu:view:${rows.repo}`;
function kept(): View {
  try {
    const text = localStorage.getItem(KEY);
    return text === null ? initial : readView(JSON.parse(text));
  } catch {
    return initial;
  }
}
const pageNow = (): PageId => PAGES.find(({ id }) => `#${id}` === location.hash)?.id ?? 'digest';
/** 埋め込んだ先が決めた明るさ。決めていなければ端末に合わせる */
const themeNow = (): 'light' | 'dark' | 'system' => {
  const { theme } = document.documentElement.dataset;
  return theme === 'light' || theme === 'dark' ? theme : 'system';
};

function Page() {
  const [page, setPage] = useState(pageNow);
  const [theme, setTheme] = useState(themeNow);
  const [view, change] = useState(kept);
  const [pull, setPull] = useState<PullRow | null>(null);
  useEffect(() => {
    const go = (): void => {
      setPage(pageNow());
      scrollTo(0, 0);
    };
    addEventListener('hashchange', go);
    const watch = new MutationObserver(() => setTheme(themeNow()));
    watch.observe(document.documentElement, { attributeFilter: ['data-theme'] });
    return () => {
      removeEventListener('hashchange', go);
      watch.disconnect();
    };
  }, []);
  const app = useMemo(
    () => ({
      rows,
      view,
      setView: (next: View) => {
        change(next);
        try {
          localStorage.setItem(KEY, JSON.stringify(next));
        } catch {
          // 残せない所で開いている。その場では使える
        }
      },
      openPull: (next: PullRow) => {
        setPull(next);
        showPull();
      },
    }),
    [view],
  );
  const { title, lead } = PAGES.find(({ id }) => id === page) ?? PAGES[0];
  const links = PAGES.map(({ id, title: name, icon }) => ({
    title: name,
    href: `#${id}`,
    icon: <Icon>{icon}</Icon>,
    current: id === page,
  }));
  return (
    <UiProvider locale="ja-JP" words={{ ja }} theme={theme}>
      <Toasts>
        <AppContext.Provider value={app}>
          <AppLayout
            title={rows.repo.split('/')[1]}
            actions={<span class="muted">{`${date(rows.now, rows.tz)} ${clock(rows.now, rows.tz)} 時点`}</span>}
            nav={<NavList label="見せ方" items={links} />}
            tabs={<BottomNav label="見せ方" items={links} />}
            width="l"
          >
            <Stack gap="xl">
              <div>
                <Heading level={1}>{title}</Heading>
                <p class="muted">{lead}</p>
              </div>
              {page === 'timeline' || page === 'explore' ? null : (
                <SegmentedControl
                  label="直近の長さ"
                  items={WINDOWS.map((hours) => ({ id: String(hours), title: `${hours}時間` }))}
                  selected={String(view.hours)}
                  onSelect={(hours) => app.setView({ ...view, hours: Number(hours) })}
                />
              )}
              {page === 'digest' ? <Digest /> : null}
              {page === 'timeline' ? <TimelineView /> : null}
              {page === 'explore' ? <Explore /> : null}
              {page === 'board' ? <BoardView initial={initial} /> : null}
            </Stack>
          </AppLayout>
          <PullDrawer pull={pull} />
        </AppContext.Provider>
      </Toasts>
    </UiProvider>
  );
}

render(<Page />, document.getElementById('app') as HTMLElement);
