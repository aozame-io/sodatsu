/** 見せ方を、同じデータで切り替える画面。 */
import { CopyIcon, FileTextIcon, HistoryIcon, LayoutIcon, SearchIcon, UsersIcon } from '@soroe/icons/preact';
import {
  AppLayout,
  BottomNav,
  Button,
  Heading,
  ja,
  Muted,
  NavList,
  SegmentedControl,
  Stack,
  Toasts,
  UiProvider,
} from '@soroe/ui/preact';
import { type ComponentChildren, render, type VNode } from 'preact';
import { useEffect, useMemo, useState } from 'preact/hooks';

import { clock, date, spanName } from '../view/metrics.ts';
import type { PullRow } from '../view/rows.ts';
import type { Screen } from '../view/screen.ts';
import { ROLES } from '../view/roles.ts';
import { type PageId, readView, type View } from '../view/view.ts';
import { BoardView } from './board.tsx';
import { Digest } from './digest.tsx';
import { Explore } from './explore.tsx';
import { AppContext, PullDrawer, showPull } from './parts.tsx';
import { ROLE_DRAWER, RoleDrawer } from './roles.tsx';
import { TimelineView } from './timeline.tsx';
import { Tip, Whole } from './whole.tsx';

const screen = JSON.parse(document.getElementById('screen')?.textContent ?? '{}') as Screen & {
  /** まとめのページ。リポジトリが 1 つなら null */
  home: string | null;
};

type About = {
  title: string;
  lead: string;
  icon: VNode;
  body: (hash: string) => ComponentChildren;
  /** 「直近」の長さと、見る人を選べる */
  tuned: boolean;
};
const PAGES: Record<PageId, About> = {
  digest: {
    title: 'めくる',
    lead: '変わったことを、分類ごとに 1 枚ずつ',
    icon: <CopyIcon />,
    body: () => <Digest />,
    tuned: true,
  },
  board: {
    title: '組む',
    lead: '見たい数字だけを、自分で並べる',
    icon: <LayoutIcon />,
    body: () => <BoardView />,
    tuned: true,
  },
  timeline: {
    title: 'たどる',
    lead: 'いつ何が入って、いつ壊れていたか',
    icon: <HistoryIcon />,
    body: () => <TimelineView />,
    tuned: false,
  },
  explore: {
    title: 'さがす',
    lead: '条件で絞って、残りの PR と比べる',
    icon: <SearchIcon />,
    body: () => <Explore />,
    tuned: false,
  },
  report: {
    title: '全部',
    lead: '',
    icon: <FileTextIcon />,
    body: (hash) => <Whole hash={hash} />,
    tuned: false,
  },
};

/** 「全部」の中の節を指すリンク */
const isSection = (hash: string): boolean => hash.startsWith('#section-');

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
      if (!isSection(location.hash)) scrollTo(0, 0);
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
  const page =
    (isSection(hash) && view.pages.includes('report') ? 'report' : view.pages.find((id) => `#${id}` === hash)) ??
    view.pages[0] ??
    'report';
  const { title, lead, body, tuned } = PAGES[page];
  const links = view.pages.map((id) => ({
    title: PAGES[id].title,
    href: `#${id}`,
    icon: PAGES[id].icon,
    current: id === page,
  }));
  return (
    <UiProvider locale="ja-JP" words={{ ja }} theme={theme}>
      <Toasts>
        <AppContext.Provider value={app}>
          <AppLayout
            title={screen.repo.split('/')[1]}
            {...(screen.home === null ? {} : { back: { href: screen.home, label: 'まとめ' } })}
            actions={<Muted>{`${date(screen.now, screen.tz)} ${clock(screen.now, screen.tz)} 時点`}</Muted>}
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
                <Stack gap="s">
                  <Heading level={1}>{title}</Heading>
                  <Muted>{lead}</Muted>
                </Stack>
              )}
              {tuned ? (
                <Stack row gap="m" align="between">
                  <SegmentedControl
                    label="直近の長さ"
                    items={screen.choices.windows.map((hours) => ({ id: String(hours), title: spanName(hours) }))}
                    selected={String(view.hours)}
                    onSelect={(hours) => app.setView({ ...view, hours: Number(hours) })}
                  />
                  <Button opens={ROLE_DRAWER}>
                    <UsersIcon /> {view.role === null ? '見る人に合わせる' : ROLES[view.role].title}
                  </Button>
                </Stack>
              ) : null}
              <div key={page}>{body(hash)}</div>
            </Stack>
          </AppLayout>
          <Tip />
          <RoleDrawer />
          {screen.rows === null ? null : <PullDrawer pull={pull} />}
        </AppContext.Provider>
      </Toasts>
    </UiProvider>
  );
}

render(<App />, document.getElementById('app') as HTMLElement);
