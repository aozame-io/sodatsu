/** グラフを押した所が、どの組か。その組に絞る条件。 */
import type { Answer, Group } from '../bi/answer.ts';
import type { Filter } from '../bi/query.ts';
import type { Column, Value } from '../bi/table.ts';

export type Opened = { rows: readonly number[]; group: Group | null };
/** 押した行がどの組のものか */
export const openedOf = ({ groups, series }: Answer, rows: readonly number[]): Opened => {
  const [first] = rows;
  const place = groups.findIndex((_, i) =>
    series.some(({ rows: all }) => first !== undefined && all[i]?.includes(first) === true),
  );
  return { rows, group: groups[place] ?? null };
};

/** その組だけに絞る条件。まとめた組と、重ねた曜日や時刻は、1 つの条件に書けない */
export function filtersOf(
  by: Column | null,
  group: Group | null,
  /** その組に入る行の、分けた列の値。数の区切りの終わりは入らないので、いちばん大きい値までにする */
  values: readonly Value[],
): Filter[] {
  if (by === null || group === null || group.rest === true) return [];
  const { value, to } = group;
  if (value === null) return [{ column: by.id, is: 'empty' }];
  if (to !== undefined) {
    const most = values.reduce<number>(
      (a, b) => (typeof b === 'number' ? Math.max(a, b) : a),
      -Infinity,
    );
    return [
      { column: by.id, is: 'over', value },
      { column: by.id, is: 'under', value: by.type === 'time' ? to - 1 : most },
    ];
  }
  if (by.type === 'time') return [];
  return by.type === 'text'
    ? [{ column: by.id, is: 'in', value: [value] }]
    : [{ column: by.id, is: 'eq', value }];
}
