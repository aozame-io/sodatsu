/** 見せ方を、同じデータで切り替える画面。 */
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

import { clock, date, spanName } from '../view/metrics.ts';
import type { PullRow } from '../view/rows.ts';
import type { Screen } from '../view/screen.ts';
import { type PageId, readView, type View } from '../view/view.ts';
import { BoardView } from './board.tsx';
import { Digest } from './digest.tsx';
import { Explore } from './explore.tsx';
import { AppContext, PullDrawer, showPull } from './parts.tsx';
import { TimelineView } from './timeline.tsx';
import { Tip, Whole } from './whole.tsx';

const screen = JSON.parse(document.getElementById('screen')?.textContent ?? '{}') as Screen & {
  /** まとめのページ。リポジトリが 1 つなら null */
  home: string | null;
};

const Icon = ({ children }: { children: ComponentChildren }) => (
  <svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    {children}
  </svg>
);
type About = { title: string; lead: string; icon: ComponentChildren; body: () => ComponentChildren; windows: boolean };
const PAGES: Record<PageId, About> = {
  digest: {
    title: 'めくる',
    lead: '変わったことを、大きい順に 1 枚ずつ',
    icon: <path d="M5 6h10v13H5zM9 3h10v13" />,
    body: () => <Digest />,
    windows: true,
  },
  board: {
    title: '組む',
    lead: '見たい数字だけを、自分で並べる',
    icon: <path d="M4 4h7v7H4zM14 4h6v4h-6zM14 11h6v9h-6zM4 14h7v6H4z" />,
    body: () => <BoardView />,
    windows: true,
  },
  timeline: {
    title: 'たどる',
    lead: 'いつ何が入って、いつ壊れていたか',
    icon: <path d="M7 4v16M7 7h11M7 12h7M7 17h10" />,
    body: () => <TimelineView />,
    windows: false,
  },
  explore: {
    title: 'さがす',
    lead: '条件で絞って、残りの PR と比べる',
    icon: <path d="M4 20V4M4 20h16M9 15h.01M13 10h.01M17 6h.01M15 15h.01" />,
    body: () => <Explore />,
    windows: false,
  },
  report: {
    title: '全部',
    lead: '',
    icon: <path d="M6 3h12v18H6zM9 8h6M9 12h6M9 16h4" />,
    body: () => <Whole />,
    windows: false,
  },
};

const KEY = `sodatsu:view:${screen.repo}`;
function kept(): View {
  try {
    const text = localStorage.getItem(KEY);
    return text === null ? screen.view : readView(JSON.parse(text), screen.choices);
  } catch {
    // 残せない所で開いているか、残した形が、いまのレポートに合わない
    return screen.view;
  }
}
/** 埋め込んだ先が決めた明るさ。決めていなければ端末に合わせる */
const themeNow = (): 'light' | 'dark' | 'system' => {
  const { theme } = document.documentElement.dataset;
  return theme === 'light' || theme === 'dark' ? theme : 'system';
};

function App() {
  const [hash, setHash] = useState(location.hash);
  const [theme, setTheme] = useState(themeNow);
  const [view, change] = useState(kept);
  const [pull, setPull] = useState<PullRow | null>(null);
  useEffect(() => {
    const go = (): void => {
      setHash(location.hash);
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
      screen,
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
  const page = view.pages.find((id) => `#${id}` === hash) ?? view.pages[0] ?? 'report';
  const { title, lead, body, windows } = PAGES[page];
  const links = view.pages.map((id) => ({
    title: PAGES[id].title,
    href: `#${id}`,
    icon: <Icon>{PAGES[id].icon}</Icon>,
    current: id === page,
  }));
  return (
    <UiProvider locale="ja-JP" words={{ ja }} theme={theme}>
      <Toasts>
        <AppContext.Provider value={app}>
          <AppLayout
            title={screen.repo.split('/')[1]}
            {...(screen.home === null ? {} : { back: { href: screen.home, label: 'まとめ' } })}
            actions={<span class="muted">{`${date(screen.now, screen.tz)} ${clock(screen.now, screen.tz)} 時点`}</span>}
            {...(links.length < 2
              ? {}
              : {
                  nav: <NavList label="見せ方" items={links} />,
                  tabs: <BottomNav label="見せ方" items={links} />,
                })}
            width="l"
          >
            <Stack gap="xl">
              {page === 'report' ? null : (
                <div>
                  <Heading level={1}>{title}</Heading>
                  <p class="muted">{lead}</p>
                </div>
              )}
              {windows ? (
                <SegmentedControl
                  label="直近の長さ"
                  items={screen.choices.windows.map((hours) => ({ id: String(hours), title: spanName(hours) }))}
                  selected={String(view.hours)}
                  onSelect={(hours) => app.setView({ ...view, hours: Number(hours) })}
                />
              ) : null}
              <div key={page}>{body()}</div>
            </Stack>
          </AppLayout>
          <Tip />
          {screen.rows === null ? null : <PullDrawer pull={pull} />}
        </AppContext.Provider>
      </Toasts>
    </UiProvider>
  );
}

render(<App />, document.getElementById('app') as HTMLElement);
