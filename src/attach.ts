/** 画面を作り終えたページに、見張りとチームの出来事を足す。 */
import type { Config } from './open.ts';
import type { Page } from './report.ts';
import { eventsFor, type TeamEvent } from './view/events.ts';
import { type Asking, type Watch, watched } from './watch.ts';

type Pages = { overview: Page | null; pages: readonly Page[] };

/** 越えたものは、どの長さの「変わった所」でも先頭に置く */
function addWatched(
  { overview, pages }: Pages,
  watches: readonly Watch[],
  asking: Omit<Asking, 'known'>,
): void {
  const known = new Set(pages.flatMap(({ tables }) => tables.map(({ id }) => id)));
  const all = pages.flatMap((page) => {
    const { findings, notes } = watched(watches, page.tables, { ...asking, known });
    page.notes.push(...notes);
    [page, ...page.variants].forEach((one) => {
      one.findings.unshift(...findings);
    });
    if (page.screen !== null) page.screen.crossed = findings;
    return findings.map((finding) => ({ ...finding, repo: page.repo ?? '' }));
  });
  if (overview !== null && overview.screen !== null) overview.screen.crossed = all;
}

function addEvents({ overview, pages }: Pages, events: readonly TeamEvent[]): void {
  [...pages, ...(overview === null ? [] : [overview])].forEach(({ repo, screen }) => {
    if (screen !== null) screen.events = eventsFor(events, repo);
  });
}

/** 「変わった所」をまとめのページに集める前に呼ぶ */
export function attach(
  all: Pages,
  { watch = [], events = [] }: Pick<Config, 'watch' | 'events'>,
  asking: Omit<Asking, 'known'>,
): void {
  addWatched(all, watch, asking);
  addEvents(all, events);
}
