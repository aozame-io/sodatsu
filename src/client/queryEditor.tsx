/** 問い合わせを作る画面。表を選んで、絞り、分け、数える。変えたものは、すぐパネルに出る。 */
import {
  Disclosure,
  Fieldset,
  Muted,
  Notice,
  NumberField,
  FormField,
  Stack,
  Switch,
} from '@najimu/ui/preact';
import { useMemo } from 'preact/hooks';

import { AFTERS, EVERIES, type Query } from '../bi/query.ts';
import { placeOf, type Table, tableAbout } from '../bi/table.ts';
import { Choose } from './choose.tsx';
import { FieldRows } from './fieldRows.tsx';
import { FilterRows } from './filterRows.tsx';
import { JoinFields } from './joinFields.tsx';
import { MeasureRows } from './measureRows.tsx';
import { AFTER_NAMES, changed, EVERY_NAMES, type QueryChange, readyTable } from './queryWords.ts';

const ORDERS = [
  { id: 'big', title: '大きい順' },
  { id: 'small', title: '小さい順' },
  { id: 'name', title: '名前の順' },
] as const;
/** time は null にもなるので、選ぶ欄での名前を決めておく */
const NEVER = ':never';

type Props = {
  tables: readonly Table[];
  query: Query;
  tz: number;
  onChange: (query: Query) => void;
};
export function QueryEditor({ tables, query, tz, onChange }: Props) {
  const { table, measure, more = [], by, split, filters = [], fields, join, time } = query;
  const base = tables.find(({ id }) => id === table);
  // 数え方だけを変えても、表は作り直さない
  const { table: joined, error: joinError } = useMemo(
    () =>
      readyTable(
        tables,
        { table, measure: { how: 'count' }, ...(join === undefined ? {} : { join }) },
        tz,
      ),
    [tables, table, join, tz],
  );
  const { table: ready, error } = useMemo(
    () =>
      readyTable(
        tables,
        {
          table,
          measure: { how: 'count' },
          ...(join === undefined ? {} : { join }),
          ...(fields === undefined ? {} : { fields }),
        },
        tz,
      ),
    [tables, table, join, fields, tz],
  );
  const set = (part: QueryChange): void => onChange(changed(query, part));
  const pickTable = (id: string | undefined): void => {
    const next = tables.find((one) => one.id === id);
    if (next === undefined || next.id === table) return;
    onChange({
      table: next.id,
      measure: { how: 'count' },
      ...(next.time === undefined ? {} : { by: next.time }),
    });
  };
  const whole = <Choose label="表" value={table} items={tables} onPick={pickTable} />;
  if (base === undefined || ready === null) return whole;

  const wrong = joinError ?? error;
  const { columns } = ready;
  const byColumn = by === undefined ? undefined : columns[placeOf(ready, by)];
  const times = columns.filter(({ type }) => type === 'time');
  const additive = [measure, ...more].every(({ how }) => how === 'count' || how === 'sum');
  return (
    <Stack gap="xl">
      <Stack gap="s">
        {whole}
        <Muted>{tableAbout(base)}</Muted>
      </Stack>
      {wrong === null ? null : <Notice tone="warning">{wrong}</Notice>}
      <Fieldset legend="数える">
        <MeasureRows
          measures={[measure, ...more]}
          columns={columns}
          canAdd={split === undefined && more.length < 4}
          onChange={([first = measure, ...rest]) =>
            set({ measure: first, more: rest.length === 0 ? undefined : rest })
          }
        />
      </Fieldset>
      <Fieldset legend="分ける">
        <Stack gap="m">
          <Choose
            label="何ごとに分けるか"
            value={by ?? ''}
            none="分けない（全部で 1 つの数字）"
            items={columns}
            onPick={(id) =>
              set({
                by: id,
                every: undefined,
                step: undefined,
                order: undefined,
                ...(id === undefined ? { split: undefined, after: undefined } : {}),
              })
            }
          />
          {byColumn?.type === 'time' ? (
            <Choose
              label="刻み"
              value={query.every ?? ''}
              none="期間に合わせる"
              items={EVERIES.map((id) => ({ id, title: EVERY_NAMES[id] }))}
              onPick={(every) => set({ every })}
            />
          ) : null}
          {byColumn?.type === 'number' ? (
            <FormField
              label={`区切りの幅${byColumn.unit === undefined ? '' : `（${byColumn.unit}）`}`}
              hint="空なら、値の広がりから決める"
            >
              {(control) => (
                <NumberField
                  {...control}
                  min={0}
                  step="any"
                  value={query.step ?? ''}
                  decreaseLabel="減らす"
                  increaseLabel="増やす"
                  onInput={(event) => {
                    const step = Number(event.currentTarget.value);
                    set({ step: step > 0 ? step : undefined });
                  }}
                />
              )}
            </FormField>
          ) : null}
          {by === undefined || more.length > 0 ? null : (
            <Choose
              label="色で分ける"
              value={split ?? ''}
              none="分けない"
              items={columns.filter(
                ({ id, type }) => id !== by && (type === 'text' || type === 'flag'),
              )}
              onPick={(id) => set({ split: id })}
            />
          )}
        </Stack>
      </Fieldset>
      <Fieldset legend="絞り込む">
        <FilterRows
          filters={filters}
          table={ready}
          tz={tz}
          onChange={(next) => set({ filters: next.length === 0 ? undefined : next })}
        />
      </Fieldset>
      {split !== undefined || base.time === undefined ? null : (
        <Switch
          checked={query.compare === true}
          onChange={(isOn) => set({ compare: isOn ? true : undefined })}
        >
          その前の期間と並べる
        </Switch>
      )}
      <Disclosure title="くわしい設定">
        <Stack gap="xl">
          <Fieldset legend="計算の項目">
            <FieldRows
              fields={fields ?? []}
              base={(joined ?? base).columns}
              columns={columns}
              tz={tz}
              onChange={(next) => set({ fields: next.length === 0 ? undefined : next })}
            />
          </Fieldset>
          {tables.length < 2 ? null : (
            <Fieldset legend="ほかの表と結びつける">
              <JoinFields
                from={base}
                tables={tables}
                join={join}
                onChange={(next) => set({ join: next })}
              />
            </Fieldset>
          )}
          {by === undefined ? null : (
            <Fieldset legend="並べ方">
              <Stack gap="m">
                <Choose
                  label="順番"
                  value={query.order ?? ''}
                  none="おまかせ"
                  items={ORDERS}
                  onPick={(order) => set({ order })}
                />
                <FormField
                  label="上からいくつまで"
                  hint="あふれた分は「そのほか」にまとめる。空なら 20"
                >
                  {(control) => (
                    <NumberField
                      {...control}
                      min={1}
                      max={200}
                      value={query.limit ?? ''}
                      decreaseLabel="減らす"
                      increaseLabel="増やす"
                      onInput={(event) => {
                        const limit = Number(event.currentTarget.value);
                        const isAble = Number.isInteger(limit) && limit >= 1 && limit <= 200;
                        set({ limit: isAble ? limit : undefined });
                      }}
                    />
                  )}
                </FormField>
                <Choose
                  label="数えた後の計算"
                  value={query.after ?? ''}
                  none="しない"
                  items={AFTERS.filter((id) => additive || (id !== 'part' && id !== 'running')).map(
                    (id) => ({ id, title: AFTER_NAMES[id] }),
                  )}
                  onPick={(after) => set({ after })}
                />
              </Stack>
            </Fieldset>
          )}
          {times.length === 0 ? null : (
            <Choose
              label="ページの期間で絞る日付"
              value={time === null ? NEVER : (time ?? '')}
              none={
                base.time === undefined
                  ? '絞らない'
                  : `標準（${columns[placeOf(ready, base.time)]?.title ?? base.time}）`
              }
              items={[...times, { id: NEVER, title: '期間を見ない（全部の行）' }]}
              onPick={(id) => set({ time: id === NEVER ? null : id })}
            />
          )}
        </Stack>
      </Disclosure>
    </Stack>
  );
}
