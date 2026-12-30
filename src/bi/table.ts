/**
 * データの表。プラグインが出し、見る人がボードの上で絞り、集計して、グラフにする。
 * 題名や時刻が 1 行ずつ入るので、画面に渡すのは内側向けのレポートだけ。
 */
import { sum } from '../math.ts';

export type Value = string | number | boolean | null;
export type Column = {
  id: string;
  title: string;
  /** time は 1970 年からのミリ秒 */
  type: 'text' | 'number' | 'time' | 'flag';
  /** 数字の単位（分、行、KB など） */
  unit?: string;
};
/** id と列の id は、残してあるパネルが指すので、変えない */
export type Table = {
  id: string;
  title: string;
  /** 1 行が何かと、入っていないもの */
  about: string;
  columns: readonly Column[];
  /** ページの期間で絞る列。省くと「いまの状態」の表で、期間を選んでも変わらない */
  time?: string;
  /** その行のページの URL が入る列 */
  link?: string;
  /** columns と同じ順 */
  rows: readonly (readonly Value[])[];
  /** 多すぎて、入れなかった行があるとき。書かなくてよい。レポートを作るときに付く */
  lack?: {
    /** 入れなかったものも合わせた行の数 */
    all: number;
    /** time の列で、全部そろっているのはこの時刻より後 */
    from?: number;
  };
};

/** 設定の tables に書いた、自分で置いた表の id の始まり。付いてくる表と重ならないようにする */
export const OWN = 'file:';
export const isOwnTable = (id: string): boolean => id.startsWith(OWN);

/** 1 つの表で画面に渡す行。新しい方から */
const MOST = 5000;
const REPO: Column = { id: 'repo', title: 'リポジトリ', type: 'text' };

export const placeOf = ({ columns }: Pick<Table, 'columns'>, id: string): number =>
  columns.findIndex((column) => column.id === id);

/** 行が多すぎれば、新しいものだけを残す。残さなかったことは lack に書く */
export function cut(table: Table): Table {
  const { rows, time, lack } = table;
  if (rows.length <= MOST) return table;
  const at = time === undefined ? -1 : placeOf(table, time);
  const sorted = at === -1 ? rows : rows.toSorted((a, b) => Number(b[at]) - Number(a[at]));
  const kept = sorted.slice(0, MOST);
  const from = Math.max(Number(kept.at(-1)?.[at] ?? 0), lack?.from ?? 0);
  return {
    ...table,
    rows: kept,
    lack: { all: lack?.all ?? rows.length, ...(at === -1 ? {} : { from }) },
  };
}

export const lackText = ({ lack }: Table): string =>
  lack === undefined
    ? ''
    : `多いので、${lack.all.toLocaleString('ja-JP')} 行のうち ${MOST.toLocaleString('ja-JP')} 行だけを入れている。`;
/** 1 行が何かと、入っていないもの。画面に出す文 */
export const tableAbout = (table: Table): string => `${table.about}${lackText(table)}`;
/** 数えるときの注意。time は期間を見る列で、since より後だけを数える。入れなかった行が関わらなければ空 */
export function lackIn(table: Table, time: string | undefined, since: number): string {
  const { lack } = table;
  if (lack === undefined) return '';
  if (time !== undefined && time === table.time && (lack.from ?? Infinity) <= since) return '';
  return `${lackText(table)}実際より少なく数えていることがある`;
}

/** リポジトリごとの同じ表を、先頭に repo の列を足して 1 つにつなぐ */
export function joined(pages: readonly { repo: string; tables: readonly Table[] }[]): Table[] {
  const each = pages.flatMap(({ repo, tables }) => tables.map((table) => ({ repo, table })));
  return [...Map.groupBy(each, ({ table }) => table.id).values()].flatMap((same) => {
    const [first] = same;
    if (first === undefined) return [];
    const { columns } = first.table;
    const all = same.flatMap(({ repo, table }) => {
      const places = columns.map(({ id }) => placeOf(table, id));
      return table.rows.map((row, i) => ({
        i,
        row: [repo, ...places.map((at) => row[at] ?? null)],
      }));
    });
    // 時刻の無い表は、つないだ順に切ると、後ろのリポジトリが丸ごと消える。どのリポジトリも前の行から残す
    const isEven = all.length > MOST && first.table.time === undefined;
    const rows = (isEven ? all.toSorted((a, b) => a.i - b.i) : all).map(({ row }) => row);
    const lacks = same.flatMap(({ table }) => table.lack ?? []);
    const froms = lacks.flatMap(({ from }) => from ?? []);
    const { lack: _, ...table } = first.table;
    return [
      cut({
        ...table,
        columns: [REPO, ...columns],
        rows,
        ...(lacks.length === 0
          ? {}
          : {
              lack: {
                all: sum(same.map((one) => one.table.lack?.all ?? one.table.rows.length)),
                ...(froms.length === 0 ? {} : { from: Math.max(...froms) }),
              },
            }),
      }),
    ];
  });
}
