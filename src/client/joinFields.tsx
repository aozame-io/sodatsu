/** もう 1 つの表を結びつける。 */
import { Muted, Stack } from '@najimu/ui/preact';

import type { Join } from '../bi/query.ts';
import type { Table } from '../bi/table.ts';
import { Choose } from './choose.tsx';

/** 名前か id が同じ、同じ種類の列。無ければ、番号どうし */
function guess(from: Table, to: Table): Pick<Join, 'left' | 'right'> | null {
  const pairs = from.columns.flatMap((left) =>
    to.columns
      .filter(({ type, id }) => type === left.type && id !== 'repo')
      .map((right) => ({ left, right })),
  );
  const found =
    pairs.find(({ left, right }) => left.id === to.id || right.id === from.id) ??
    // 「pulls」の番号を「pull」という列で持つ、という形が多い
    pairs.find(
      ({ left, right }) =>
        (from.id.startsWith(right.id) && left.id === 'number') ||
        (to.id.startsWith(left.id) && right.id === 'number'),
    ) ??
    pairs.find(({ left, right }) => left.id === right.id && left.type !== 'time') ??
    pairs[0];
  return found === undefined ? null : { left: found.left.id, right: found.right.id };
}

type Props = {
  from: Table;
  tables: readonly Table[];
  join: Join | undefined;
  onChange: (join: Join | undefined) => void;
};
export function JoinFields({ from, tables, join, onChange }: Props) {
  const others = tables.filter(({ id }) => id !== from.id);
  const to = others.find(({ id }) => id === join?.table);
  return (
    <Stack gap="m">
      <Choose
        label="結びつける表"
        value={join?.table ?? ''}
        none="結びつけない"
        items={others}
        onPick={(id) => {
          const next = others.find((one) => one.id === id);
          const on = next === undefined ? null : guess(from, next);
          onChange(next === undefined || on === null ? undefined : { table: next.id, ...on });
        }}
      />
      {join === undefined || to === undefined ? null : (
        <>
          <Choose
            label={`「${from.title}」の列`}
            value={join.left}
            items={from.columns}
            onPick={(left) => {
              if (left !== undefined) onChange({ ...join, left });
            }}
          />
          <Choose
            label={`それと同じ値の、「${to.title}」の列`}
            value={join.right}
            items={to.columns}
            onPick={(right) => {
              if (right !== undefined) onChange({ ...join, right });
            }}
          />
          <Muted>
            値が同じ行をつなぐ。相手が無い行も残る。相手がいくつあっても、件数と合計は二重に数えない。
          </Muted>
        </>
      )}
    </Stack>
  );
}
