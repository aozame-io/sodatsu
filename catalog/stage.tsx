/** 見本を置く囲み。期間を選ぶ、見せ方を変えるなどは、本物と同じに動く。変えたものは残さない。 */
import { chartsJa } from '@najimu/charts/preact';
import { dashboardJa } from '@najimu/dashboard/preact';
import { ja, Toasts, UiProvider } from '@najimu/ui/preact';
import type { ComponentChildren } from 'preact';
import { useMemo, useState } from 'preact/hooks';

import { type App, AppContext } from '../src/client/context.ts';
import { showPull } from '../src/client/drawers.ts';
import { PullDrawer } from '../src/client/parts.tsx';
import { countIn } from '../src/view/count.ts';
import type { PullRow } from '../src/view/rows.ts';
import { type Days, termOf, termOfDays } from '../src/view/term.ts';
import { LINKS, type Sample, SCREENS } from './sample.ts';

const WORDS = { ja: [ja, chartsJa, dashboardJa] };

type Props = { theme: 'light' | 'dark'; sample: Sample; children: ComponentChildren };
export function Stage({ theme, sample, children }: Props) {
  const screen = SCREENS[sample];
  const [view, setView] = useState(screen.view);
  const [days, setDays] = useState<Days | null>(null);
  const [pull, setPull] = useState<PullRow | null>(null);
  const app = useMemo((): App => {
    const term =
      days === null ? termOf(screen.now, view.hours) : termOfDays(days, screen.now, screen.tz);
    return {
      screen: countIn(screen, term),
      links: LINKS,
      view,
      saveView: setView,
      term,
      days,
      pickDays: setDays,
      openPull: (next) => {
        setPull(next);
        showPull();
      },
    };
  }, [screen, view, days]);
  return (
    <UiProvider locale="ja-JP" words={WORDS} theme={theme}>
      <Toasts>
        <AppContext.Provider value={app}>
          {children}
          <PullDrawer pull={pull} />
        </AppContext.Provider>
      </Toasts>
    </UiProvider>
  );
}
