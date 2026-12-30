/** ボード全体の絞り込みを、前からある数字のパネルにも効かせる。PR の行を絞り、残ったもので数え直す。 */
import { filtersFor, passerOf } from '../bi/filter.ts';
import type { Filter, Query } from '../bi/query.ts';
import type { Table } from '../bi/table.ts';
import { startOf } from '../period.ts';
import { countIn } from './count.ts';
import { METRICS } from './metrics.ts';
import type { Rows } from './rows.ts';
import { type Screen, viewpointsOf } from './screen.ts';
import type { Term } from './term.ts';
import type { PanelId } from './view.ts';

/** PR の列で絞るときに見る表 */
const PULLS = 'pulls';
const REPO: Table = {
  id: 'repo',
  title: 'リポジトリ',
  about: '',
  rows: [],
  columns: [{ id: 'repo', title: 'リポジトリ', type: 'text' }],
};

/** PR の列で絞れるパネルがあるときに、選べる列を PR の表から出すための問い合わせ */
export const PULLS_QUERY: Query = { table: PULLS, measure: { how: 'count' } };

/** どの列で絞れるか。pull は PR の列とリポジトリ、repo はリポジトリだけ、none は絞れない */
export function reachOf(id: PanelId): 'pull' | 'repo' | 'none' {
  if (id === 'falls' || id === 'viewpoints') return 'pull';
  // 変わった所には、PR ではなく CI の回を数える数字も並ぶ
  if (id === 'changes') return 'repo';
  const metric = METRICS.find((one) => one.id === id.split(':')[0]);
  if (metric === undefined) return 'none';
  return metric.id === 'mainFail' ? 'repo' : 'pull';
}

/** 一覧から 1 つも選んでいない絞り込みは、何も絞らない */
const isOn = (filter: Filter): boolean => filter.is !== 'in' || filter.value.length > 0;
/** 絞り込みを、この表に効くものと効かないものに分ける */
export function split(
  table: Table | null,
  filters: readonly Filter[],
): { works: Filter[]; misses: Filter[] } {
  const on = filters.filter(isOn);
  const works = table === null ? [] : filtersFor(table, on);
  return { works, misses: on.filter((one) => !works.includes(one)) };
}
/** 絞り込みを、このパネルに効くものと効かないものに分ける */
export function splitFor(
  id: PanelId,
  { repo, tables }: Pick<Screen, 'repo' | 'tables'>,
  filters: readonly Filter[],
): { works: Filter[]; misses: Filter[] } {
  const reach = reachOf(id);
  const pulls = tables.find((table) => table.id === PULLS);
  if (reach === 'pull' && pulls !== undefined) return split(pulls, filters);
  const canPick = reach !== 'none' && repo === null;
  return split(canPick ? REPO : null, filters);
}

/** 番号は、リポジトリの間で重なる */
const nameOf = (repo: unknown, number: unknown): string => `${String(repo)}#${String(number)}`;
function rowsFor(rows: Rows, pulls: Table | undefined, works: readonly Filter[]): Rows {
  const onRepo = works.filter(({ column }) => column === 'repo');
  const onPull = works.filter(({ column }) => column !== 'repo');
  const passes = passerOf(REPO, onRepo);
  const mine = <T extends { repo: string }>(list: readonly T[]): T[] =>
    list.filter(({ repo }) => passes([repo]));
  const kept = { ...rows, pulls: mine(rows.pulls), direct: mine(rows.direct) };
  const narrowed: Rows = {
    ...kept,
    first:
      onRepo.length === 0
        ? rows.first
        : Math.min(
            rows.now,
            ...kept.pulls.map(({ created }) => created),
            ...kept.direct.map(({ at }) => at),
          ),
    pullRuns: mine(rows.pullRuns),
    mainRuns: mine(rows.mainRuns),
    red: mine(rows.red),
    releases: mine(rows.releases),
  };
  if (onPull.length === 0 || pulls === undefined) return narrowed;
  const [repoAt, numberAt] = ['repo', 'number'].map((id) =>
    pulls.columns.findIndex((column) => column.id === id),
  );
  const names = new Set(
    pulls.rows
      .filter(passerOf(pulls, onPull))
      .map((row) => nameOf(row[repoAt ?? -1] ?? rows.repo, row[numberAt ?? -1])),
  );
  const left = narrowed.pulls.filter(({ repo, number }) => names.has(nameOf(repo, number)));
  const ids = new Set(left.map(({ id }) => id));
  return {
    ...narrowed,
    pulls: left,
    pullRuns: narrowed.pullRuns.filter(({ pull }) => pull !== null && ids.has(pull)),
  };
}

/** 同じ絞り込みのパネルが並ぶので、数え直したものを使い回す */
const counted = new WeakMap<Screen, Map<string, Screen>>();
const MOST_KEPT = 12;

/** 絞った行で数え直した画面。works は splitFor で選んだもの */
export function narrowScreen(screen: Screen, works: readonly Filter[], term: Term): Screen {
  const { rows, tables, members } = screen;
  if (rows === null || works.length === 0) return screen;
  const kept = counted.get(screen) ?? new Map<string, Screen>();
  counted.set(screen, kept);
  const key = `${term.key} ${JSON.stringify(works)}`;
  const found = kept.get(key);
  if (found !== undefined) return found;
  const own = rowsFor(
    rows,
    tables.find(({ id }) => id === PULLS),
    works,
  );
  const passes = passerOf(
    REPO,
    works.filter(({ column }) => column === 'repo'),
  );
  const made = countIn(
    {
      ...screen,
      rows: own,
      first: startOf(own.first, own.tz),
      viewpoints: viewpointsOf(own),
      numbers: {},
      spent: {},
      tail: {},
      members: members.filter(({ repo }) => passes([repo])),
    },
    term,
  );
  if (kept.size >= MOST_KEPT) kept.clear();
  kept.set(key, made);
  return made;
}
