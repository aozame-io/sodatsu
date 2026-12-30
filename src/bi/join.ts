/** 2 つの表を結びつける。左の行は、相手が無くても残す。 */
import type { Join } from './query.ts';
import type { Column, Table, Value } from './table.ts';

/** 結びつけた後の行の上限 */
export const MOST_JOINED = 50_000;
export type Joined = {
  table: Table;
  /** 左の表の列の数。ここから後ろは、相手の表の列 */
  width: number;
  /** 行ごとの、元の行の番号。相手が無ければ -1 */
  left: number[];
  right: number[];
  cut: boolean;
};
const joinedId = (table: string, column: string): string => `${table}.${column}`;
const indexOf = (columns: readonly Column[], id: string, title: string): number => {
  const index = columns.findIndex((column) => column.id === id);
  if (index === -1) throw new Error(`「${title}」の表に、「${id}」という列は無い`);
  return index;
};

export function joined(left: Table, right: Table, on: Join): Joined {
  const a = indexOf(left.columns, on.left, left.title);
  const b = indexOf(right.columns, on.right, right.title);
  // PR の番号などは、リポジトリが違えば別のもの。まとめのページでは、同じリポジトリの中だけをつなぐ
  const [repoA, repoB] = [left, right].map(({ columns }) =>
    columns.findIndex(({ id }) => id === 'repo'),
  );
  const both = repoA !== undefined && repoB !== undefined && repoA !== -1 && repoB !== -1;
  const keyOf = (row: readonly Value[], column: number, repo: number | undefined) =>
    JSON.stringify([row[column], both && repo !== undefined ? row[repo] : null]);
  const found = new Map<string, number[]>();
  right.rows.forEach((row, i) => {
    if ((row[b] ?? null) === null) return;
    const key = keyOf(row, b, repoB);
    const list = found.get(key);
    if (list === undefined) found.set(key, [i]);
    else list.push(i);
  });
  const pairs = left.rows.flatMap((row, i): [number, number][] => {
    const list = (row[a] ?? null) === null ? undefined : found.get(keyOf(row, a, repoA));
    return list === undefined ? [[i, -1]] : list.map((j) => [i, j]);
  });
  const kept = pairs.slice(0, MOST_JOINED);
  const none: Value[] = right.columns.map(() => null);
  return {
    table: {
      ...left,
      columns: [
        ...left.columns,
        ...right.columns.map((column) => ({
          ...column,
          id: joinedId(right.id, column.id),
          title: `${right.title}の${column.title}`,
        })),
      ],
      rows: kept.map(([i, j]) => [...(left.rows[i] ?? []), ...(right.rows[j] ?? none)]),
    },
    width: left.columns.length,
    left: kept.map(([i]) => i),
    right: kept.map(([, j]) => j),
    cut: pairs.length > kept.length,
  };
}
