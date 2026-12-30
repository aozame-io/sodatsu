/** 行の一覧から、ボードで使う表を作る。列の定義と、その値の出し方を 1 か所に書く。 */
import type { Column, Table, Value } from '../bi/table.ts';

export type Field<Row> = Column & { of: (row: Row) => Value };

export const tableOf = <Row>(
  about: Pick<Table, 'id' | 'title' | 'about' | 'time'>,
  fields: readonly Field<Row>[],
  rows: readonly Row[],
): Table => ({
  ...about,
  link: 'url',
  columns: fields.map(({ id, title, type, unit }) => ({
    id,
    title,
    type,
    ...(unit === undefined ? {} : { unit }),
  })),
  rows: rows.map((row) => fields.map(({ of }) => of(row))),
});
