/** グラフを押した所の、元の行。 */
import { FilterIcon } from '@najimu/icons/preact';
import {
  Button,
  type Column as GridColumn,
  DataTable,
  Dialog,
  DialogActions,
  Empty,
  Link,
  Muted,
  Stack,
} from '@najimu/ui/preact';

import type { Answer } from '../bi/answer.ts';
import { labelOf } from '../bi/groups.ts';
import type { Filter } from '../bi/query.ts';
import { placeOf, type Value } from '../bi/table.ts';
import { stamp } from '../time.ts';
import { amountText } from '../units.ts';
import { useApp } from './context.ts';
import { filtersOf, type Opened } from './opened.ts';

/** 1 度に見せる行。これより多いときは、絞ってもらう */
const MOST_ROWS = 200;

/** 行の名前。行き先があれば、リンクにする */
const nameOf = (text: string, href: Value | undefined) => (
  <span class="name">
    {typeof href === 'string' && /^https?:/u.test(href) ? <Link href={href}>{text}</Link> : text}
  </span>
);

type Row = { id: string; cells: readonly Value[] };
type Props = {
  answer: Answer;
  opened: Opened;
  /** この組で、ボード全体を絞る。できないときは渡さない */
  onNarrow?: (filters: Filter[]) => void;
  onClose: () => void;
};
export function Drill({ answer: { from, by }, opened: { rows, group }, onNarrow, onClose }: Props) {
  const { tz } = useApp().screen;
  const linkAt = from.link === undefined ? -1 : placeOf(from, from.link);
  const shown = from.columns.flatMap((column, at) => (at === linkAt ? [] : [{ column, at }]));
  // 1 列目が行の名前になる。題名があれば、それを前に出す
  const titled = shown.toSorted(
    (a, b) => Number(b.column.id === 'title') - Number(a.column.id === 'title'),
  );
  const columns = titled.map(({ column, at }, i): GridColumn<Row> => {
    const text = ({ cells }: Row): string => {
      const value = cells[at] ?? null;
      return typeof value === 'number' && column.type === 'number' && column.unit !== undefined
        ? amountText(value, column.unit)
        : labelOf(value, column, tz);
    };
    return {
      id: column.id,
      title: column.title,
      sortable: true,
      ...(column.type === 'number' ? { end: true } : {}),
      ...(i === 0 ? {} : { hideable: true, nowrap: column.type !== 'text' }),
      value: ({ cells }) => {
        const value = cells[at] ?? null;
        if (column.type === 'time' && typeof value === 'number') return stamp(value, tz);
        return typeof value === 'boolean' ? Number(value) : value;
      },
      cell: (row) => (i === 0 ? nameOf(text(row), row.cells[linkAt]) : text(row)),
    };
  });
  const byAt = by === null ? -1 : placeOf(from, by.id);
  const narrowing = filtersOf(
    by,
    group,
    rows.map((row) => from.rows[row]?.[byAt] ?? null),
  );
  const count = rows.length.toLocaleString('ja-JP');
  return (
    <Dialog
      open
      wide
      title={group === null || group.label === '' ? '元の行' : group.label}
      description={`${from.title} ${count}行`}
      onClose={onClose}
    >
      <Stack gap="l">
        {onNarrow === undefined || narrowing.length === 0 ? null : (
          <Stack row>
            <Button onClick={() => onNarrow(narrowing)}>
              <FilterIcon /> ボード全体を「{group?.label}」に絞る
            </Button>
          </Stack>
        )}
        {rows.length > MOST_ROWS ? (
          <Muted>
            {count}行のうち、はじめの {MOST_ROWS} 行だけを出している。
          </Muted>
        ) : null}
        <DataTable
          label="元の行"
          columns={columns}
          rows={rows.slice(0, MOST_ROWS).map((row) => ({
            id: String(row),
            cells: from.rows[row] ?? [],
          }))}
          empty={<Empty title="行が無い">この組に入る行は無い</Empty>}
        />
      </Stack>
      <DialogActions>
        <Button onClick={onClose}>閉じる</Button>
      </DialogActions>
    </Dialog>
  );
}
