/** 直近とその前を比べた数字の、1 行の書き方。 */
import { List, Stack } from '@najimu/ui/preact';

import type { Compared } from '../view/compare.ts';
import { show, titleOf } from '../view/metrics.ts';
import { put } from './paceWords.ts';
import { ToneBadge } from './parts.tsx';

const amounts = (item: Compared): string =>
  `${item.prev.value === null ? '—' : show(item.prev.value)} → ${put(item, item.last.value)}`;

export function Line({ item, branch }: { item: Compared; branch: string }) {
  return (
    <span class="item">
      <span>{titleOf(item.metric, branch)}</span>
      <Stack row gap="m">
        <span class="digits">{amounts(item)}</span>
        {item.finding === null ? null : <ToneBadge tone={item.finding.tone} />}
      </Stack>
    </span>
  );
}
export function Lines({
  label,
  items,
  branch,
}: {
  label: string;
  items: readonly Compared[];
  branch: string;
}) {
  return (
    <List label={label} items={items.map((item) => ({ id: item.metric.id, item }))}>
      {({ item }) => <Line item={item} branch={branch} />}
    </List>
  );
}
