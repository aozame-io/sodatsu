/** 見せ方を、同じデータで切り替える画面。 */
import { chartsJa } from '@najimu/charts/preact';
import { dashboardJa } from '@najimu/dashboard/preact';
import { FileTextIcon, GitPullRequestIcon, HomeIcon, LayoutIcon } from '@najimu/icons/preact';
import {
  AppLayout,
  BottomNav,
  ja,
  Muted,
  type NavEntry,
  NavList,
  Stack,
  TabPanel,
  Tabs,
  Toasts,
  UiProvider,
} from '@najimu/ui/preact';
import type { VNode } from 'preact';
import { useEffect, useMemo, useState } from 'preact/hooks';

import { rec } from '../json.ts';
import { readPanels } from '../view/boards.ts';
import { countIn } from '../view/count.ts';
import { clock, date } from '../view/metrics.ts';
import type { PullRow } from '../view/rows.ts';
import type { Screen } from '../view/screen.ts';
import { type Days, readDays, termOf, termOfDays } from '../view/term.ts';
import { type PageId, readView, type View } from '../view/view.ts';
import { BoardView } from './board.tsx';
import { AppContext, type Links, shortName } from './context.ts';
import { Digest } from './digest.tsx';
import { showPull } from './drawers.ts';
import { Explore } from './explore.tsx';
import { FixedBoard } from './fixedBoard.tsx';
import { Head } from './head.tsx';
import { LiveCard } from './live.tsx';
import { PullDrawer } from './parts.tsx';
import { RepoDigest } from './repoDigest.tsx';
import { contentsOf } from './sections.ts';
import { TermPicker } from './termPicker.tsx';
import { TimelineView } from './timeline.tsx';
import { Whole } from './whole.tsx';

// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- 書き出すときに、同じ版の sodatsu が入れたもの
const screen = JSON.parse(document.querySelector('#screen')?.textContent ?? '{}') as Screen & {
  links: Links;
  /** 見るだけの配信か */
  live: boolean;
};
const { repo, links: pages, live } = screen;

/** 左の一覧の行き先。1 つの場所に、見せ方が 2 つあることもある */
type Place = {
  title: string;
  icon: VNode;
  pages: readonly PageId[];
};
const PLACES: readonly Place[] = [
  { title: '概要', icon: <HomeIcon />, pages: ['digest'] },
  {
    title: 'PR',
    icon: <GitPullRequestIcon />,
    pages: ['timeline', 'explore'],
  },
  { title: '指標', icon: <FileTextIcon />, pages: ['report'] },
  {
    title: 'ボード',
    icon: <LayoutIcon />,
    pages: ['board'],
  },
];
const placeOf = (page: PageId): Place | undefined =>
  PLACES.find((place) => place.pages.includes(page));
/** 同じ場所の中での呼び名 */
const TABS: Partial<Record<PageId, string>> = { timeline: '時間の順', explore: '条件で絞る' };

const BODIES: Record<PageId, (hash: string) => VNode> = {
  digest: () => (repo === null ? <RepoDigest /> : <Digest />),
  timeline: () => <TimelineView />,
  explore: () => <Explore />,
  report: (hash) => <Whole hash={hash} />,
  board: (hash) => (live ? <FixedBoard hash={hash} /> : <BoardView hash={hash} />),
};

/** 「指標」の中の節を指すリンク */
const isSection = (hash: string): boolean => hash.startsWith('#section-');

const WORDS = [ja, chartsJa, dashboardJa];
/** サイドバーの幅と開閉を残す名前。同じレポートのページでそろえ、同じ場所に置いたほかのレポートとは分ける */
const LAYOUT = `sodatsu:${pages.repos.length === 0 ? repo : pages.repos.map(({ name }) => name).join(' ')}`;
const KEY = `sodatsu:view:${repo ?? pages.repos.map(({ name }) => name).join(' ')}`;
/** 日で決めた期間は、開いているタブの間だけ残す。次の日に開いて、古い期間のままだと気づきにくいため */
const DAYS = `${LAYOUT}:days`;
function keptDays(): Days | null {
  try {
    return screen.rows === null
      ? null
      : readDays(JSON.parse(sessionStorage.getItem(DAYS) ?? 'null'), screen);
  } catch {
    return null;
  }
}
function kept(): View {
  try {
    const text = localStorage.getItem(KEY);
    if (text === null) return screen.view;
    // 見る人の立場（role）を選べたころに残した形も、並べたパネルごと読む
    const { role: _, ...view } = rec(JSON.parse(text));
    // 選べなくなった長さや、無くなったパネルが残っていても、ほかは捨てない
    const { hours, panels } = view;
    const able = screen.choices.windows.some((one) => one === hours);
    // 見るだけの配信では、残すのは期間だけ。並びは、いつも設定ファイルのものを見せる
    if (live) return able ? { ...screen.view, hours: Number(hours) } : screen.view;
    return readView(
      {
        ...view,
        hours: able ? hours : screen.view.hours,
        ...(Array.isArray(panels) ? { panels: readPanels(panels, screen.choices) } : {}),
      },
      screen.choices,
    );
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

/** 「指標」の節への目次。分類ごと */
const contents: NavEntry[] = contentsOf().map(([group, items]) => ({
  section: true,
  id: group,
  title: group,
  items,
}));

/** ページを変えずに、ほかのリポジトリへ移る */
const reposOn = (page: PageId): NavEntry[] => [
  {
    section: true,
    id: 'repos',
    title: 'リポジトリ',
    items: [
      { title: 'まとめ', href: `${pages.home}#${page}`, current: repo === null },
      ...pages.repos.map(({ name, href }) => ({
        title: shortName(name, pages.repos),
        href: `${href}#${page}`,
        current: name === repo,
      })),
    ],
  },
];

export function App() {
  const [hash, setHash] = useState(location.hash);
  const [theme, setTheme] = useState(themeNow);
  const [view, setView] = useState(kept);
  const [days, setDays] = useState(keptDays);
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
  const app = useMemo(() => {
    const term =
      days === null ? termOf(screen.now, view.hours) : termOfDays(days, screen.now, screen.tz);
    const pickDays = (next: Days | null): void => {
      setDays(next);
      try {
        if (next === null) sessionStorage.removeItem(DAYS);
        else sessionStorage.setItem(DAYS, JSON.stringify(next));
      } catch {
        // 残せない所で開いている。その場では使える
      }
    };
    return {
      screen: countIn(screen, term),
      term,
      days,
      pickDays,
      links: pages,
      view,
      saveView: (next: View) => {
        setView(next);
        if (next.hours !== view.hours) pickDays(null);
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
    };
  }, [view, days]);
  const page =
    (isSection(hash) && view.pages.includes('report')
      ? 'report'
      : // ボードは、「#board/」の後ろで 1 枚を選ぶ
        view.pages.find((id) => `#${id}` === hash.split('/')[0])) ??
    view.pages[0] ??
    'report';
  const place = placeOf(page);
  const tabs = view.pages.filter((id) => place?.pages.includes(id) === true);
  // 並びは、設定の pages で先に出てくる順
  const links = [...new Set(view.pages.flatMap((id) => placeOf(id) ?? []))].map((one) => ({
    title: one.title,
    href: `#${view.pages.find((id) => one.pages.includes(id)) ?? page}`,
    icon: one.icon,
    current: one === place,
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
              <Muted>{`${live ? 'レポートは ' : ''}${date(screen.now, screen.tz)} ${clock(screen.now, screen.tz)} 時点`}</Muted>
            }
            {...(links.length < 2 && pages.repos.length === 0
              ? {}
              : {
                  nav: (
                    <Stack gap="l">
                      <NavList label="ページ" items={links} />
                      {pages.repos.length === 0 ? null : (
                        <NavList label="リポジトリ" items={reposOn(page)} />
                      )}
                    </Stack>
                  ),
                  navResizable: true,
                  navCollapsible: 'rail' as const,
                  remember: LAYOUT,
                  ...(links.length < 2 ? {} : { tabs: <BottomNav label="ページ" items={links} /> }),
                })}
            {...(page === 'report' && contents.length > 0
              ? {
                  aside: <NavList label="目次" items={contents} />,
                  asideLabel: '目次',
                  defaultAsideWidth: 240,
                }
              : {})}
            width="l"
          >
            <Stack gap="xl">
              {place?.title === 'PR' ? (
                <Head title="PR" lead={`${app.term.name}に入ったもの。`}>
                  <TermPicker />
                </Head>
              ) : null}
              {live && page === 'digest' ? <LiveCard /> : null}
              {tabs.length < 2 ? (
                <div key={page}>{BODIES[page](hash)}</div>
              ) : (
                <>
                  <Tabs
                    id="pulls"
                    label="PR の見かた"
                    items={tabs.map((id) => ({ id, title: TABS[id] ?? id }))}
                    selected={page}
                    onSelect={(id) => {
                      location.hash = id;
                    }}
                  />
                  <TabPanel key={page} tabs="pulls" selected={page}>
                    {BODIES[page](hash)}
                  </TabPanel>
                </>
              )}
            </Stack>
          </AppLayout>
          {screen.rows === null ? null : <PullDrawer pull={pull} />}
        </AppContext.Provider>
      </Toasts>
    </UiProvider>
  );
}
