/** 画面の形。設定ファイルの view と、見る人が画面の上で変えたものは、どちらもこれ。 */
import type { Filter } from '../bi/query.ts';
import { readFilters } from '../bi/readQuery.ts';
import { LIMITS, type Limits } from '../findings.ts';
import { rec } from '../json.ts';
import { type Asked, isOwn, type OwnId, readAsked } from './asked.ts';
import { METRICS, type MetricId } from './metrics.ts';
import type { Spot } from './placing.ts';

/** digest は「概要」、timeline は「PR」の時間順、explore は「PR」の絞り込み、report は「指標」、board は「ボード」 */
export type PageId = 'digest' | 'board' | 'timeline' | 'explore' | 'report';
/**
 * 数字だけ（wait）、その動き（wait:chart）、リポジトリごとの比べ（wait:repos。まとめのページだけ）、変わった所、期間の中で落ちた PR、種類ごとの割合、
 * 自分で作るもの（data: と text:）、プラグインの節（report: の後ろがプラグインの名前）
 */
export type PanelId =
  | MetricId
  | `${MetricId}:chart`
  | `${MetricId}:repos`
  | 'changes'
  | 'falls'
  | 'viewpoints'
  | `report:${string}`
  | OwnId;
export type PanelPlace = Asked & {
  id: PanelId;
  /** 1〜4。4 列のうち何列を使うか */
  width?: number;
  /** 1〜4 */
  height?: number;
  /** 画面で動かしたあとの場所と大きさ。広い画面の 12 列で数える。あれば width と height より優先する */
  at?: Spot;
  /** 省くと、中身の名前 */
  title?: string;
  /** このパネルだけの「直近」の長さ（時間）。省くと、ページで選んだ期間 */
  hours?: number;
  /** まとめのページで、このリポジトリだけの数字にする */
  repo?: string;
  /** 同じ id のパネルを 2 つ以上置くときに、見分ける名前 */
  key?: string;
};
export const TITLE_LIMIT = 60;
export const keyOf = ({ id, key }: PanelPlace): string => key ?? id;
export type View = {
  /** 出す見せ方。1 つ目が、開いたときの画面 */
  pages: PageId[];
  /** 「直近」の長さ（時間）。同じ長さの、その前と比べる */
  hours: number;
  limits: Limits;
  /** 越えたら（下回ったら）印を付ける数字 */
  goals: Partial<Record<MetricId, number>>;
  panels: PanelPlace[];
  /** ボードの、表から作ったパネル全部に効く絞り込み */
  filters?: Filter[];
};
/** 設定に書く形。省いたものは既定になる */
export type ViewConfig = {
  pages?: readonly PageId[];
  hours?: number;
  limits?: Partial<Limits>;
  goals?: Partial<Record<MetricId, number>>;
  panels?: readonly (PanelId | PanelPlace)[];
  filters?: readonly Filter[];
};

/** このレポートで選べるもの */
export type Choices = {
  /** データの始まり。どのリポジトリのページでも同じ長さを選べるように、いちばん古いものにそろえる */
  since: number;
  /** 省いたときの「直近」の長さ */
  hours: number;
  /** 数字が用意してある長さ。null なら、min 以上のどれでもよい（これから数える） */
  windows: readonly number[] | null;
  min: number;
  /** PR の題名と時刻を画面に渡すか */
  rows: boolean;
  /** まとめのページか。リポジトリを比べるパネルを選べる */
  many: boolean;
  /** プラグインの名前 */
  plugins: readonly string[];
  /** そのうち、このページに節があるもの。使っていないもの（Issue など）は、節ごと出ない */
  shown: readonly string[];
};

const metricIds = METRICS.map(({ id }) => id);
const PAGES: readonly PageId[] = ['digest', 'timeline', 'explore', 'report', 'board'];
/** 1 本ずつの PR が要るもの */
const NEEDS_ROWS: ReadonlySet<string> = new Set(['timeline', 'explore', 'falls']);

const pagesOf = ({ rows }: Choices): PageId[] => PAGES.filter((id) => rows || !NEEDS_ROWS.has(id));
export const panelsOf = ({ rows, many, plugins }: Choices): PanelId[] => [
  'changes',
  ...metricIds,
  ...metricIds.map((id) => `${id}:chart` as const),
  ...(many ? metricIds.map((id) => `${id}:repos` as const) : []),
  ...(rows ? (['falls'] as const) : []),
  'viewpoints',
  ...plugins.map((name) => `report:${name}` as const),
];

/** 何も決めていないときの「ボード」 */
const PANELS: readonly PanelPlace[] = [
  { id: 'changes', width: 2 },
  { id: 'firstPass' },
  { id: 'ciTime' },
  { id: 'ciTime:chart', width: 2 },
  { id: 'wait' },
  { id: 'merged' },
];

/** こちらで決めた並びを、このページに合わせる。出せないものは抜く */
export function fitting(panels: readonly PanelPlace[], choices: Choices): PanelPlace[] {
  const able = panelsOf({ ...choices, plugins: choices.shown });
  return (choices.many ? comparing(panels) : panels).filter(({ id }) =>
    isOwn(id) ? choices.rows || id.startsWith('text:') : able.includes(id),
  );
}
/** まとめのページでは、数字も動きも、リポジトリを比べる形にする */
function comparing(panels: readonly PanelPlace[]): PanelPlace[] {
  const placed = panels.map((panel): PanelPlace => {
    const metric = metricIds.find((id) => id === panel.id.split(':')[0]);
    return metric === undefined ? { ...panel } : { id: `${metric}:repos`, width: 2 };
  });
  return placed.filter(({ id }, i) => placed.findIndex((one) => one.id === id) === i);
}

function amount(value: unknown, name: string, min: number, max: number): number {
  if (typeof value !== 'number' || !(value >= min && value <= max))
    throw new Error(`${name} は ${min} から ${max} までの数字にする`);
  return value;
}
function known<T extends string>(value: unknown, all: readonly T[], what: string): T {
  const found = all.find((one) => one === value);
  if (found !== undefined) return found;
  if (typeof value === 'string' && NEEDS_ROWS.has(value))
    throw new Error(`${what}「${value}」は、PR の題名と時刻が要るので、公開のレポートでは出せない`);
  if (typeof value === 'string' && metricIds.some((id) => value === `${id}:repos`))
    throw new Error(
      `${what}「${value}」は、リポジトリを比べるものなので、まとめのページ（設定の overview）でだけ使える`,
    );
  throw new Error(`${what}「${String(value)}」は無い。あるもの: ${all.join('、')}`);
}
function listOf(value: unknown, name: string): unknown[] {
  if (!Array.isArray(value)) throw new Error(`${name} は [ ] で囲んだ一覧にする`);
  return value;
}
function noTwice(ids: readonly string[], name: string): void {
  const twice = ids.find((id, i) => ids.indexOf(id) !== i);
  if (twice !== undefined) throw new Error(`${name} に「${twice}」が 2 つある`);
}
function fields(value: unknown, name: string, names: readonly string[]): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw new Error(`${name} は { } で囲む`);
  const given = rec(value);
  const unknown = Object.keys(given).find((key) => !names.includes(key));
  if (unknown !== undefined) throw new Error(`${name} に「${unknown}」という設定は無い`);
  return given;
}

/** 数字が用意してある長さか、これから数えられる長さか */
function readHours(value: unknown, name: string, { min, windows }: Choices): number {
  const hours = amount(value, name, min, 24 * 366);
  if (windows !== null && !windows.includes(hours))
    throw new Error(`${name} は ${windows.join('、')} のどれかにする`);
  return hours;
}
function words(value: unknown, name: string): string {
  if (typeof value !== 'string' || value.trim() === '' || value.length > TITLE_LIMIT)
    throw new Error(`${name} は 1 文字から ${TITLE_LIMIT} 文字までにする`);
  return value;
}
function idOf(id: unknown, choices: Choices): PanelId {
  if (!isOwn(id)) return known(id, panelsOf(choices), 'panels の');
  if (choices.rows || id.startsWith('text:')) return id;
  throw new Error(`panels の「${id}」は、1 行ずつの表が要るので、公開のレポートでは出せない`);
}
function readSpot(value: unknown, name: string): Spot {
  const given = fields(value, name, ['column', 'row', 'width', 'height']);
  const cells = (side: string, max: number): number =>
    Math.round(amount(given[side], `${name} の ${side}`, 1, max));
  return {
    column: cells('column', 1000),
    row: cells('row', 10_000),
    width: cells('width', 200),
    height: cells('height', 200),
  };
}
export function readPanel(panel: unknown, choices: Choices): PanelPlace {
  const place = fields(typeof panel === 'string' ? { id: panel } : panel, 'panels の中', [
    'id',
    'width',
    'height',
    'at',
    'title',
    'hours',
    'repo',
    'key',
    'query',
    'look',
    'style',
    'text',
  ]);
  const { title, hours, repo, key } = place;
  const id = idOf(place['id'], choices);
  const size = (name: 'width' | 'height') =>
    place[name] === undefined ? {} : { [name]: amount(place[name], `${id} の ${name}`, 1, 4) };
  if (repo !== undefined && !choices.many)
    throw new Error(`${id} の repo は、まとめのページ（設定の overview）でだけ使える`);
  return {
    id,
    ...size('width'),
    ...size('height'),
    ...(place['at'] === undefined ? {} : { at: readSpot(place['at'], `${id} の at`) }),
    ...(title === undefined ? {} : { title: words(title, `${id} の title`) }),
    ...(hours === undefined ? {} : { hours: readHours(hours, `${id} の hours`, choices) }),
    ...(repo === undefined || typeof repo !== 'string' ? {} : { repo }),
    ...(key === undefined ? {} : { key: words(key, `${id} の key`) }),
    ...readAsked(id, place),
  };
}

/** 書いてあるものを確かめる。間違いは、どこがどう違うかを文にして投げる */
export function readView(input: unknown, choices: Choices): View {
  const given = fields(input, 'view', ['pages', 'hours', 'limits', 'goals', 'panels', 'filters']);
  const pages = listOf(given['pages'] ?? pagesOf(choices), 'pages').map((id) =>
    known(id, pagesOf(choices), 'pages の'),
  );
  if (pages.length === 0) throw new Error('pages が空。見せ方を 1 つは書く');
  noTwice(pages, 'pages');

  const hours = readHours(given['hours'] ?? choices.hours, 'hours', choices);

  const limits = { ...LIMITS, ...fields(given['limits'] ?? {}, 'limits', Object.keys(LIMITS)) };
  const goals: View['goals'] = {};
  Object.entries(fields(given['goals'] ?? {}, 'goals', metricIds)).forEach(([name, value]) => {
    const id = metricIds.find((one) => one === name);
    if (id !== undefined) goals[id] = amount(value, `goals の ${id}`, 0, 1_000_000);
  });

  const panels = listOf(given['panels'] ?? fitting(PANELS, choices), 'panels').map((panel) =>
    readPanel(panel, choices),
  );
  // 同じものを、期間やリポジトリを変えて並べるときは、key で見分ける
  noTwice(panels.map(keyOf), 'panels');
  const filters = readFilters(given['filters'] ?? [], 'view');
  return {
    pages,
    hours,
    limits: {
      points: amount(limits.points, 'limits の points', 1, 100),
      ratio: amount(limits.ratio, 'limits の ratio', 1.05, 10),
      count: amount(limits.count, 'limits の count', 1, 1000),
    },
    goals,
    panels,
    ...(filters.length === 0 ? {} : { filters }),
  };
}

/** 1 行に 1 つずつ書いた配列 */
const listText = (items: readonly unknown[]): string =>
  items.length === 0
    ? '[]'
    : `[\n${items.map((item) => `    ${JSON.stringify(item)}`).join(',\n')}\n  ]`;

/** 設定ファイルの view に貼れる形 */
export function viewText({ pages, hours, limits, goals, panels, filters = [] }: View): string {
  return `{
  "pages": ${JSON.stringify(pages)},
  "hours": ${hours},
  "limits": ${JSON.stringify(limits)},
  "goals": ${JSON.stringify(goals)},
  "panels": ${listText(panels)}${filters.length === 0 ? '' : `,\n  "filters": ${listText(filters)}`}
}`;
}
