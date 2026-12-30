/** 見る人が作ったボード。レポートに付いてくる 1 枚（view の panels）とは別に、ブラウザの中に残す。 */
import { rec } from '../json.ts';
import { type Choices, fitting, keyOf, type PanelId, type PanelPlace, readPanel } from './view.ts';

export type Board = { id: string; name: string; panels: PanelPlace[] };
export type Boards = {
  /** 最後に開いていたボード。次に開いたとき、ここから始める */
  last: string;
  own: Board[];
};
/** レポートに付いてくるボードの id */
export const FIRST = 'first';
export const NONE: Boards = { last: FIRST, own: [] };
export const NAME_LIMIT = 40;

/** 残す形の版。幅の数え方などを変えたら上げて、readBoards で前の形から直す */
const VERSION = 1;
export const boardsText = (boards: Boards): string =>
  JSON.stringify({ version: VERSION, ...boards });

/** 並びを読む。レポートから無くなったパネルは抜き、選べなくなった長さは、ページの期間に戻す */
export function readPanels(panels: readonly unknown[], choices: Choices): PanelPlace[] {
  const attempt = (panel: unknown): PanelPlace[] => {
    try {
      return [readPanel(panel, choices)];
    } catch {
      return [];
    }
  };
  const read = panels.flatMap((panel) => {
    const [whole] = attempt(panel);
    if (whole !== undefined) return [whole];
    const { hours: _, ...rest } = rec(panel);
    return attempt(rest);
  });
  return read.filter((panel, i) => placeIn(read, keyOf(panel)) === i);
}

/** 残してあったものを読む。いまのレポートに無いパネルは抜き、残りは捨てない */
export function readBoards(input: unknown, choices: Choices): Boards {
  const { last, own } = rec(input);
  const boards = (Array.isArray(own) ? own : []).flatMap((one): Board[] => {
    const { id, name, panels } = rec(one);
    // id は URL の # の後ろにも入る
    if (typeof id !== 'string' || !/^[a-z0-9]+$/u.test(id) || id === FIRST) return [];
    if (typeof name !== 'string' || !Array.isArray(panels)) return [];
    return [{ id, name, panels: readPanels(panels, choices) }];
  });
  const unique = boards.filter((one, i) => boards.findIndex(({ id }) => id === one.id) === i);
  return {
    last: unique.some(({ id }) => id === last) ? String(last) : FIRST,
    own: unique,
  };
}

const placeIn = (panels: readonly PanelPlace[], key: string): number =>
  panels.findIndex((panel) => keyOf(panel) === key);
/** 重ならない key を付ける。1 つ目は id のままでよいので、付けない */
export function keyed(panels: readonly PanelPlace[], panel: PanelPlace): PanelPlace {
  const { key: _, ...rest } = panel;
  const key = freeName(panel.id, panels.map(keyOf));
  return key === panel.id ? rest : { ...rest, key };
}
export type PanelChange = {
  [Name in 'title' | 'hours' | 'repo' | 'width' | 'height']?: PanelPlace[Name] | undefined;
} & { id?: PanelId };
/** 1 つのパネルの設定を変える。undefined を渡したものは、省いた形に戻る */
export function changePanel(
  panels: readonly PanelPlace[],
  key: string,
  change: PanelChange,
): PanelPlace[] {
  return panels.map((panel) => {
    if (keyOf(panel) !== key) return panel;
    const { id, key: _, ...rest } = { ...panel, ...change };
    const set = Object.fromEntries(Object.entries(rest).filter(([, value]) => value !== undefined));
    // 見せ方（id）を変えても、同じパネルのままにする
    return { id, ...set, ...(id === key ? {} : { key }) };
  });
}
/** 同じ設定のパネルを、すぐ後ろに足す */
export function copyPanel(panels: readonly PanelPlace[], key: string): [PanelPlace[], string] {
  const at = placeIn(panels, key);
  const from = panels[at];
  if (from === undefined) return [[...panels], key];
  const copy = keyed(panels, from);
  return [panels.toSpliced(at + 1, 0, copy), keyOf(copy)];
}

export const addBoard = ({ own }: Boards, board: Board): Boards => ({
  last: board.id,
  own: [...own, board],
});
export const changeBoard = (
  boards: Boards,
  id: string,
  part: Partial<Omit<Board, 'id'>>,
): Boards => ({
  ...boards,
  own: boards.own.map((one) => (one.id === id ? { ...one, ...part } : one)),
});
export const removeBoard = ({ last, own }: Boards, id: string): Boards => ({
  last: last === id ? FIRST : last,
  own: own.filter((one) => one.id !== id),
});
/** 消したボードを、元の場所に戻す */
export const returnBoard = ({ own }: Boards, board: Board, at: number): Boards => ({
  last: board.id,
  own: own.some(({ id }) => id === board.id) ? own : own.toSpliced(at, 0, board),
});
/** 外したパネルを、元の場所に戻す。そのあとの変更は残す */
export const returnPanel = (
  panels: readonly PanelPlace[],
  panel: PanelPlace,
  at: number,
): PanelPlace[] =>
  placeIn(panels, keyOf(panel)) === -1 ? panels.toSpliced(at, 0, panel) : [...panels];

/** ほかと重ならない名前。「速さ」があれば「速さ 2」 */
export function freeName(name: string, taken: readonly string[]): string {
  if (!taken.includes(name)) return name;
  const numbers = Array.from({ length: taken.length + 1 }, (_, i) => `${name} ${i + 2}`);
  return numbers.find((one) => !taken.includes(one)) ?? name;
}

export type Template = { id: string; name: string; about: string; panels: PanelPlace[] };
const TEMPLATES: readonly Template[] = [
  {
    id: 'speed',
    name: '速さ',
    about: 'マージとリリースまでの時間と、どこで止まっているか',
    panels: [
      { id: 'wait' },
      { id: 'wait:chart', width: 2 },
      { id: 'lead' },
      { id: 'merged' },
      { id: 'lines' },
      { id: 'report:stalls', width: 4 },
    ],
  },
  {
    id: 'passing',
    name: '通り方',
    about: '一発で通った割合と、main が落ちた割合',
    panels: [
      { id: 'firstPass' },
      { id: 'firstPass:chart', width: 2 },
      { id: 'mainFail' },
      { id: 'viewpoints', width: 2 },
      { id: 'falls', width: 2 },
    ],
  },
  {
    id: 'ci',
    name: 'CI',
    about: 'CI にかかる時間と、落ちてから通るまで',
    panels: [
      { id: 'ciTime' },
      { id: 'ciTime:chart', width: 2 },
      { id: 'mainFail' },
      { id: 'report:ci-falls', width: 4 },
    ],
  },
];
/** 新しいボードの始まりの形。このページで出せるパネルだけにする */
export const templatesFor = (choices: Choices): Template[] =>
  TEMPLATES.map((one) => ({ ...one, panels: fitting(one.panels, choices) })).filter(
    ({ panels }) => panels.length > 0,
  );
