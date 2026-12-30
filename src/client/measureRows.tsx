/** 何を数えるか。いくつも並べられる。 */
import { PlusIcon, TrashIcon } from '@najimu/icons/preact';
import { Button, IconButton, Stack } from '@najimu/ui/preact';

import { HOW_NAMES } from '../bi/measure.ts';
import type { Measure } from '../bi/query.ts';
import type { Column } from '../bi/table.ts';
import { Choose } from './choose.tsx';
import { columnsFor, howsFor, withHow } from './queryWords.ts';

type Props = {
  measures: readonly Measure[];
  columns: readonly Column[];
  /** 系列に分けているときは、1 つしか数えられない */
  canAdd: boolean;
  onChange: (measures: Measure[]) => void;
};
export function MeasureRows({ measures, columns, canAdd, onChange }: Props) {
  const hows = howsFor(columns).map((id) => ({ id, title: HOW_NAMES[id] }));
  return (
    <Stack gap="m">
      {measures.map((measure, i) => (
        // oxlint-disable-next-line react/no-array-index-key -- 数える項目には名前が無く、同じものを 2 つ置ける
        <Stack key={i} gap="s">
          <Stack row gap="s" align="between">
            <Choose
              label={i === 0 ? '数え方' : `数え方 ${i + 1}`}
              value={measure.how}
              items={hows}
              onPick={(how) => {
                if (how !== undefined) onChange(measures.with(i, withHow(measure, how, columns)));
              }}
            />
            {i === 0 ? null : (
              <IconButton
                icon={<TrashIcon />}
                label={`数え方 ${i + 1} を外す`}
                onClick={() => onChange(measures.toSpliced(i, 1))}
              />
            )}
          </Stack>
          {measure.how === 'count' ? null : (
            <Choose
              label={measure.how === 'share' ? '「はい」の割合を出す列' : '数える列'}
              value={measure.column ?? ''}
              items={columnsFor(measure.how, columns)}
              onPick={(column) => {
                if (column !== undefined) onChange(measures.with(i, { how: measure.how, column }));
              }}
            />
          )}
        </Stack>
      ))}
      {canAdd ? (
        <Stack row>
          <Button size="s" onClick={() => onChange([...measures, { how: 'count' }])}>
            <PlusIcon /> 数え方を足す
          </Button>
        </Stack>
      ) : null}
    </Stack>
  );
}
