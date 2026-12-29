/** 見せ方を、同じデータで切り替える画面。 */
import { chartsJa } from '@najimu/charts/preact';
import { dashboardJa } from '@najimu/dashboard/preact';
import { FileTextIcon, GitPullRequestIcon, HomeIcon, LayoutIcon } from '@najimu/icons/preact';
import {
  AppLayout,
  BottomNav,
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
import type { VNode } from 'preact';
import { useEffect, useMemo, useState } from 'preact/hooks';

import { rec } from '../json.ts';
import { clock, date } from '../view/metrics.ts';
import type { PullRow } from '../view/rows.ts';
import type { Screen } from '../view/screen.ts';
import { type PageId, readView, type View } from '../view/view.ts';
import { BoardView } from './board.tsx';
import { AppContext, type Links, shortName } from './context.ts';
import { Digest } from './digest.tsx';
import { showPull } from './drawers.ts';
import { Explore } from './explore.tsx';
import { PullDrawer, SpanPicker } from './parts.tsx';
import { RepoDigest } from './repoDigest.tsx';
import { TimelineView } from './timeline.tsx';
import { Whole } from './whole.tsx';

// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- 書き出すときに、同じ版の sodatsu が入れたもの
const screen = JSON.parse(document.querySelector('#screen')?.textContent ?? '{}') as Screen & {
  links: Links;
};
const { repo, links: pages } = screen;

/** 左の一覧の行き先。1 つの場所に、見せ方が 2 つあることもある */
type Place = {
  title: string;
  icon: VNode;
  pages: readonly PageId[];
  /** 省くと、画面が自分で見出しを出す */
  lead?: string;
};
const PLACES: readonly Place[] = [
  { title: '概要', icon: <HomeIcon />, pages: ['digest'] },
  {
    title: 'PR',
    icon: <GitPullRequestIcon />,
    pages: ['timeline', 'explore'],
    lead: '入った PR を、1 本ずつ見る',
  },
  { title: '指標', icon: <FileTextIcon />, pages: ['report'] },
  {
    title: 'ボード',
    icon: <LayoutIcon />,
    pages: ['board'],
    lead: '見たい数字だけを、自分で並べる',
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
  board: () => <BoardView />,
};

/** 「指標」の中の節を指すリンク */
const isSection = (hash: string): boolean => hash.startsWith('#section-');

const WORDS = [ja, chartsJa, dashboardJa];
/** サイドバーの幅と開閉を残す名前。同じレポートのページでそろえ、同じ場所に置いたほかのレポートとは分ける */
const LAYOUT = `sodatsu:${pages.repos.length === 0 ? repo : pages.repos.map(({ name }) => name).join(' ')}`;
const KEY = `sodatsu:view:${repo ?? pages.repos.map(({ name }) => name).join(' ')}`;
function kept(): View {
  try {
    const text = localStorage.getItem(KEY);
    if (text === null) return screen.view;
    // 見る人の立場（role）を選べたころに残した形も、並べたパネルごと読む
    const { role: _, ...view } = rec(JSON.parse(text));
    return readView(view, screen.choices);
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
              <Muted>{`${date(screen.now, screen.tz)} ${clock(screen.now, screen.tz)} 時点`}</Muted>
            }
            {...(links.length < 2
              ? {}
              : {
                  nav: <NavList label="ページ" items={links} />,
                  navResizable: true,
                  navCollapsible: 'rail' as const,
                  remember: LAYOUT,
                  tabs: <BottomNav label="ページ" items={links} />,
                })}
            width="l"
          >
            <Stack gap="xl">
              {pages.repos.length === 0 ? null : <RepoSwitch page={page} />}
              {place?.lead === undefined ? null : (
                <Stack gap="s">
                  <Heading level={1}>{place.title}</Heading>
                  <Muted>{place.lead}</Muted>
                </Stack>
              )}
              {tabs.length < 2 ? null : (
                <Stack row>
                  <SegmentedControl
                    label="PR の見かた"
                    items={tabs.map((id) => ({ id, title: TABS[id] ?? id }))}
                    value={page}
                    onChange={(id) => {
                      location.hash = id;
                    }}
                  />
                </Stack>
              )}
              {page === 'board' ? <SpanPicker /> : null}
              <div key={page}>{BODIES[page](hash)}</div>
            </Stack>
          </AppLayout>
          {screen.rows === null ? null : <PullDrawer pull={pull} />}
        </AppContext.Provider>
      </Toasts>
    </UiProvider>
  );
}
