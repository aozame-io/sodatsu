/** 見せ方を、同じデータで切り替える画面。 */
import { chartsJa } from '@najimu/charts/preact';
import { dashboardJa } from '@najimu/dashboard/preact';
import {
  CopyIcon,
  FileTextIcon,
  HistoryIcon,
  LayoutIcon,
  SearchIcon,
  UsersIcon,
} from '@najimu/icons/preact';
import { mediaJa } from '@najimu/media/preact';
import {
  AppLayout,
  BottomNav,
  Button,
  Heading,
  ja,
  Muted,
  NavList,
  SegmentedControl,
  Select,
  Stack,
  Toasts,
  UiProvider,
} from '@najimu/ui/preact';
import type { ComponentChildren, VNode } from 'preact';
import { useEffect, useMemo, useState } from 'preact/hooks';

import { clock, date, spanName } from '../view/metrics.ts';
import { ROLES } from '../view/roles.ts';
import type { PullRow } from '../view/rows.ts';
import type { Screen } from '../view/screen.ts';
import { type PageId, readView, type View } from '../view/view.ts';
import { BoardView } from './board.tsx';
import { AppContext, type Links, shortName } from './context.ts';
import { Digest, RepoDigest } from './digest.tsx';
import { ROLE_DRAWER, showPull } from './drawers.ts';
import { Explore } from './explore.tsx';
import { PullDrawer } from './parts.tsx';
import { RoleDrawer } from './roles.tsx';
import { TimelineView } from './timeline.tsx';
import { Whole } from './whole.tsx';

// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- 書き出すときに、同じ版の sodatsu が入れたもの
const screen = JSON.parse(document.querySelector('#screen')?.textContent ?? '{}') as Screen & {
  links: Links;
};
const { repo, links: pages } = screen;

type About = {
  title: string;
  lead: string;
  /** まとめのページでの lead。省くと同じ */
  many?: string;
  icon: VNode;
  body: (hash: string) => ComponentChildren;
  /** 「直近」の長さと、見る人を選べる */
  tuned: boolean;
};
const PAGES: Record<PageId, About> = {
  digest: {
    title: 'めくる',
    lead: '変わったことを、分類ごとに 1 枚ずつ',
    many: '変わったことを、リポジトリごとに 1 枚ずつ',
    icon: <CopyIcon />,
    body: () => (repo === null ? <RepoDigest /> : <Digest />),
    tuned: true,
  },
  board: {
    title: '組む',
    lead: '見たい数字だけを、自分で並べる',
    many: '見たい数字だけを並べて、リポジトリを比べる',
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

const WORDS = [ja, chartsJa, dashboardJa, mediaJa];
/** サイドバーの幅と開閉を残す名前。同じレポートのページでそろえ、同じ場所に置いたほかのレポートとは分ける */
const LAYOUT = `sodatsu:${pages.repos.length === 0 ? repo : pages.repos.map(({ name }) => name).join(' ')}`;
const KEY = `sodatsu:view:${repo ?? pages.repos.map(({ name }) => name).join(' ')}`;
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

/** 見せ方を変えずに、ほかのリポジトリへ移る */
function RepoSwitch({ page }: { page: PageId }) {
  return (
    <Select
      aria-label="リポジトリを切り替える"
      value={repo ?? ''}
      onChange={(e) => {
        const to = pages.repos.find(({ name }) => name === e.currentTarget.value);
        location.href = `${to?.href ?? pages.home}#${page}`;
      }}
    >
      <option value="">まとめ（{pages.repos.length} つのリポジトリ）</option>
      {pages.repos.map(({ name }) => (
        <option key={name} value={name}>
          {name}
        </option>
      ))}
    </Select>
  );
}

export function App() {
  const [hash, setHash] = useState(location.hash);
  const [theme, setTheme] = useState(themeNow);
  const [view, setView] = useState(kept);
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
      links: pages,
      view,
      saveView: (next: View) => {
        setView(next);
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
    (isSection(hash) && view.pages.includes('report')
      ? 'report'
      : view.pages.find((id) => `#${id}` === hash)) ??
    view.pages[0] ??
    'report';
  const { title, lead, many, body, tuned } = PAGES[page];
  const links = view.pages.map((id) => ({
    title: PAGES[id].title,
    href: `#${id}`,
    icon: PAGES[id].icon,
    current: id === page,
  }));
  return (
    <UiProvider locale="ja-JP" words={{ ja: WORDS }} theme={theme}>
      <Toasts>
        <AppContext.Provider value={app}>
          <AppLayout
            title={repo === null ? 'まとめ' : shortName(repo, pages.repos)}
            {...(repo === null || pages.repos.length === 0
              ? {}
              : { back: { href: pages.home, label: 'まとめ' } })}
            actions={
              <Muted>{`${date(screen.now, screen.tz)} ${clock(screen.now, screen.tz)} 時点`}</Muted>
            }
            {...(links.length < 2
              ? {}
              : {
                  nav: <NavList label="見せ方" items={links} />,
                  navResizable: true,
                  navCollapsible: 'rail' as const,
                  remember: LAYOUT,
                  tabs: <BottomNav label="見せ方" items={links} />,
                })}
            width="l"
          >
            <Stack gap="xl">
              {pages.repos.length === 0 ? null : <RepoSwitch page={page} />}
              {page === 'report' ? null : (
                <Stack gap="s">
                  <Heading level={1}>{title}</Heading>
                  <Muted>{(repo === null ? many : undefined) ?? lead}</Muted>
                </Stack>
              )}
              {tuned ? (
                <Stack row gap="m" align="between">
                  <SegmentedControl
                    label="直近の長さ"
                    items={screen.choices.windows.map((hours) => ({
                      id: String(hours),
                      title: spanName(hours),
                    }))}
                    value={String(view.hours)}
                    onChange={(hours) => app.saveView({ ...view, hours: Number(hours) })}
                  />
                  <Button opens={ROLE_DRAWER}>
                    <UsersIcon /> {view.role === null ? '見る人に合わせる' : ROLES[view.role].title}
                  </Button>
                </Stack>
              ) : null}
              <div key={page}>{body(hash)}</div>
            </Stack>
          </AppLayout>
          <RoleDrawer />
          {screen.rows === null ? null : <PullDrawer pull={pull} />}
        </AppContext.Provider>
      </Toasts>
    </UiProvider>
  );
}
