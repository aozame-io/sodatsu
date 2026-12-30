/**
 * データの表。プラグインが出し、見る人がボードの上で絞り、集計して、グラフにする。
 * 題名や時刻が 1 行ずつ入るので、画面に渡すのは内側向けのレポートだけ。
 */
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
};

/** 1 つの表で画面に渡す行。新しい方から */
const MOST = 5000;
const REPO: Column = { id: 'repo', title: 'リポジトリ', type: 'text' };

export const placeOf = ({ columns }: Pick<Table, 'columns'>, id: string): number =>
  columns.findIndex((column) => column.id === id);

/** 行が多すぎれば、新しいものだけを残す。残さなかったことは about に書く */
export function cut(table: Table): Table {
  const { rows, about, time } = table;
  if (rows.length <= MOST) return table;
  const at = time === undefined ? -1 : placeOf(table, time);
  const sorted = at === -1 ? rows : rows.toSorted((a, b) => Number(b[at]) - Number(a[at]));
  const all = rows.length.toLocaleString('ja-JP');
  return {
    ...table,
    rows: sorted.slice(0, MOST),
    about: `${about}多いので、${all} 行のうち ${MOST.toLocaleString('ja-JP')} 行だけを入れている。`,
  };
}

/** リポジトリごとの同じ表を、先頭に repo の列を足して 1 つにつなぐ */
export function joined(pages: readonly { repo: string; tables: readonly Table[] }[]): Table[] {
  const all = pages.flatMap(({ repo, tables }) => tables.map((table) => ({ repo, table })));
  return [...Map.groupBy(all, ({ table }) => table.id).values()].flatMap((same) => {
    const [first] = same;
    if (first === undefined) return [];
    const { columns } = first.table;
    const rows = same.flatMap(({ repo, table }) => {
      const places = columns.map(({ id }) => placeOf(table, id));
      return table.rows.map((row) => [repo, ...places.map((at) => row[at] ?? null)]);
    });
    return [cut({ ...first.table, columns: [REPO, ...columns], rows })];
  });
}
