/** 画面の形。設定ファイルの view と、見る人が画面の上で変えたものは、どちらもこれ。 */
import { LIMITS, type Limits } from '../findings.ts';
import { rec } from '../json.ts';
import { METRICS, type MetricId } from './metrics.ts';
import { isRole, type RoleId, ROLES } from './roles.ts';

/** digest は「めくる」、board は「組む」、timeline は「たどる」、explore は「さがす」、report は全部の指標 */
export type PageId = 'digest' | 'board' | 'timeline' | 'explore' | 'report';
/**
 * 数字だけ（wait）、その動き（wait:chart）、リポジトリごとの比べ（wait:repos。まとめのページだけ）、変わった所、直近で落ちた PR、種類ごとの割合、
 * プラグインの節（report: の後ろがプラグインの名前）
 */
export type PanelId =
  | MetricId
  | `${MetricId}:chart`
  | `${MetricId}:repos`
  | 'changes'
  | 'falls'
  | 'viewpoints'
  | `report:${string}`;
/** width と height は 1〜4。幅は、4 列のうち何列を使うか */
export type PanelPlace = { id: PanelId; width?: number; height?: number };
export type View = {
  /** 出す見せ方。1 つ目が、開いたときの画面 */
  pages: PageId[];
  /** 見る人の立場。「めくる」で先に出す分類と、「組む」の最初の形が決まる。null なら、どこにも寄せない */
  role: RoleId | null;
  /** 「直近」の長さ（時間）。同じ長さの、その前と比べる */
  hours: number;
  limits: Limits;
  /** 越えたら（下回ったら）印を付ける数字 */
  goals: Partial<Record<MetricId, number>>;
  panels: PanelPlace[];
};
/** 設定に書く形。省いたものは既定になる */
export type ViewConfig = {
  pages?: readonly PageId[];
  role?: RoleId | null;
  hours?: number;
  limits?: Partial<Limits>;
  goals?: Partial<Record<MetricId, number>>;
  panels?: readonly (PanelId | PanelPlace)[];
};

/** このレポートで選べるもの */
export type Choices = {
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
const PAGES: readonly PageId[] = ['digest', 'board', 'timeline', 'explore', 'report'];
/** 1 本ずつの PR が要るもの */
const NEEDS_ROWS: ReadonlySet<string> = new Set(['timeline', 'explore', 'falls']);

export const pagesOf = ({ rows }: Choices): PageId[] =>
  PAGES.filter((id) => rows || !NEEDS_ROWS.has(id));
export const panelsOf = ({ rows, many, plugins }: Choices): PanelId[] => [
  'changes',
  ...metricIds,
  ...metricIds.map((id) => `${id}:chart` as const),
  ...(many ? metricIds.map((id) => `${id}:repos` as const) : []),
  ...(rows ? (['falls'] as const) : []),
  'viewpoints',
  ...plugins.map((name) => `report:${name}` as const),
];

/** 何も決めていないときの「組む」 */
const PANELS: readonly PanelPlace[] = [
  { id: 'changes', width: 2 },
  { id: 'firstPass' },
  { id: 'ciTime' },
  { id: 'ciTime:chart', width: 2 },
  { id: 'wait' },
  { id: 'merged' },
];

/** 立場ごとの最初の形。このページに出せないものは抜く */
export function panelsFor(role: RoleId | null, choices: Choices): PanelPlace[] {
  const able = panelsOf({ ...choices, plugins: choices.shown });
  const panels = role === null ? PANELS : ROLES[role].panels;
  return (choices.many ? comparing(panels) : panels).filter(({ id }) => able.includes(id));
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

/** 書いてあるものを確かめる。間違いは、どこがどう違うかを文にして投げる */
export function readView(input: unknown, choices: Choices): View {
  const given = fields(input, 'view', ['pages', 'role', 'hours', 'limits', 'goals', 'panels']);
  const pages = listOf(given['pages'] ?? pagesOf(choices), 'pages').map((id) =>
    known(id, pagesOf(choices), 'pages の'),
  );
  if (pages.length === 0) throw new Error('pages が空。見せ方を 1 つは書く');
  noTwice(pages, 'pages');

  const role = given['role'] ?? null;
  if (role !== null && !isRole(role))
    throw new Error(
      `role「${typeof role === 'string' ? role : JSON.stringify(role)}」は無い。あるもの: ${Object.keys(ROLES).join('、')}`,
    );

  const hours = amount(given['hours'] ?? choices.hours, 'hours', choices.min, 24 * 366);
  if (choices.windows !== null && !choices.windows.includes(hours))
    throw new Error(`hours は ${choices.windows.join('、')} のどれかにする`);

  const limits = { ...LIMITS, ...fields(given['limits'] ?? {}, 'limits', Object.keys(LIMITS)) };
  const goals: View['goals'] = {};
  Object.entries(fields(given['goals'] ?? {}, 'goals', metricIds)).forEach(([name, value]) => {
    const id = metricIds.find((one) => one === name);
    if (id !== undefined) goals[id] = amount(value, `goals の ${id}`, 0, 1_000_000);
  });

  const panels = listOf(given['panels'] ?? panelsFor(role, choices), 'panels').map(
    (panel): PanelPlace => {
      const place = fields(typeof panel === 'string' ? { id: panel } : panel, 'panels の中', [
        'id',
        'width',
        'height',
      ]);
      const id = known(place['id'], panelsOf(choices), 'panels の');
      const size = (name: 'width' | 'height') =>
        place[name] === undefined ? {} : { [name]: amount(place[name], `${id} の ${name}`, 1, 4) };
      return { id, ...size('width'), ...size('height') };
    },
  );
  noTwice(
    panels.map(({ id }) => id),
    'panels',
  );
  return {
    pages,
    role,
    hours,
    limits: {
      points: amount(limits.points, 'limits の points', 1, 100),
      ratio: amount(limits.ratio, 'limits の ratio', 1.05, 10),
      count: amount(limits.count, 'limits の count', 1, 1000),
    },
    goals,
    panels,
  };
}

/** 1 行に 1 つずつ書いた配列 */
const listText = (items: readonly unknown[]): string =>
  items.length === 0
    ? '[]'
    : `[\n${items.map((item) => `    ${JSON.stringify(item)}`).join(',\n')}\n  ]`;

/** 設定ファイルの view に貼れる形 */
export function viewText({ pages, role, hours, limits, goals, panels }: View): string {
  return `{
  "pages": ${JSON.stringify(pages)},
  "role": ${JSON.stringify(role)},
  "hours": ${hours},
  "limits": ${JSON.stringify(limits)},
  "goals": ${JSON.stringify(goals)},
  "panels": ${listText(panels)}
}`;
}
