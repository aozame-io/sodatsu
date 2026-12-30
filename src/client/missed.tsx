/** ボード全体の絞り込みのうち、このパネルには効かなかったもの。黙っていると、絞った数字に見える。 */
import { Badge, Stack } from '@najimu/ui/preact';

import type { Filter } from '../bi/query.ts';
import { useApp } from './context.ts';

export function Missed({ filters }: { filters: readonly Filter[] }) {
  const { tables } = useApp().screen;
  if (filters.length === 0) return null;
  const columns = tables.flatMap((table) => table.columns);
  const names = filters.map(
    ({ column }) => columns.find(({ id }) => id === column)?.title ?? column,
  );
  return (
    <Stack row>
      <Badge tone="warning">「{[...new Set(names)].join('」「')}」の絞り込みは効いていない</Badge>
    </Stack>
  );
}
