/** 数える前の表を作る。結びつけて、計算の項目を足す。 */
import { formulaOf } from './formula.ts';
import { joined, MOST_JOINED } from './join.ts';
import type { Field, Query } from './query.ts';
import { type Column, lackText, type Table, type Value } from './table.ts';

export type Prepared = {
  table: Table;
  /** その列で、同じものと見る行。-1 は行そのもの。結びつけで増えた行を、二重に数えないため */
  sameFor: (column: number) => (row: number) => number;
  notes: string[];
};
const self = (row: number): number => row;
type Side = 'left' | 'right' | 'both';

const tableOf = (tables: readonly Table[], id: string): Table => {
  const table = tables.find((one) => one.id === id);
  if (table === undefined) throw new Error(`「${id}」という表は、このレポートに無い`);
  return table;
};

/** 計算の項目を足す。前に書いた項目も、後の式から読める */
function withFields(table: Table, fields: readonly Field[], tz: number): Table {
  if (fields.length === 0) return table;
  const columns: Column[] = [...table.columns];
  const runs = fields.map(({ id, title, formula, unit }) => {
    if (columns.some((column) => column.id === id))
      throw new Error(`「${id}」という列は、もうある`);
    try {
      const { type, run, unit: own } = formulaOf(formula, columns, tz);
      const shown = unit ?? own;
      columns.push({ id, title, type, ...(shown === undefined ? {} : { unit: shown }) });
      return run;
    } catch (error) {
      throw new Error(`計算の項目「${title}」: ${error instanceof Error ? error.message : ''}`, {
        cause: error,
      });
    }
  });
  return {
    ...table,
    columns,
    rows: table.rows.map((row) => {
      const longer: Value[] = [...row];
      runs.forEach((run) => {
        longer.push(run(longer));
      });
      return longer;
    }),
  };
}

export function prepare(tables: readonly Table[], query: Query, tz: number): Prepared {
  const { table: id, join, fields = [] } = query;
  const base = tableOf(tables, id);
  if (join === undefined)
    return { table: withFields(base, fields, tz), sameFor: () => self, notes: [] };

  const other = tableOf(tables, join.table);
  const { table, width, left, right, cut } = joined(base, other, join);
  const full = withFields(table, fields, tz);
  // 式が片方の表だけを読んでいれば、その項目も、その表の行ごとに 1 つ
  const sides: Side[] = table.columns.map((_, i) => (i < width ? 'left' : 'right'));
  fields.forEach(({ formula }) => {
    const reads = formulaOf(formula, full.columns, tz).reads.map((read) =>
      full.columns.findIndex((column) => column.id === read),
    );
    const from = new Set(reads.map((index) => sides[index] ?? 'both'));
    const [only = 'both'] = from;
    sides.push(from.size === 1 ? only : 'both');
  });
  return {
    table: full,
    sameFor: (column) => {
      const side = column === -1 ? 'left' : sides[column];
      if (side === 'left') return (row) => left[row] ?? row;
      return side === 'right' ? (row) => right[row] ?? row : self;
    },
    notes: [
      ...(cut
        ? [`結びつけた行が ${MOST_JOINED.toLocaleString('ja-JP')} を越えたので、残りは数えていない`]
        : []),
      ...(other.lack === undefined
        ? []
        : [`「${other.title}」は、${lackText(other)}相手が見つからない行がある`]),
    ],
  };
}
