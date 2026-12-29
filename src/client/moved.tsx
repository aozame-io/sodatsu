/** スマホの幅の表で、直近とその前を 1 列にまとめる部品。 */
import { Stack } from '@najimu/ui/preact';
import type { ComponentChildren } from 'preact';

import type { Compared } from '../view/compare.ts';
import { put } from '../view/metrics.ts';

/** その前から直近への動きを 書き、印を下に置く。入らなければ、値の途中ではなく矢印の後で折る */
export function Moved({
  item: { metric, prev, last },
  children,
}: {
  item: Compared;
  children: ComponentChildren;
}) {
  return (
    <Stack gap="s">
      <div>
        <span class="unbroken">{put(metric, prev.value)} →</span>{' '}
        <strong class="unbroken">{put(metric, last.value)}</strong>
      </div>
      <div class="unbroken">{children}</div>
    </Stack>
  );
}
