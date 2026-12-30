/** 残す絞り込み（Filter）と、FilterBar の形を行き来する。 */
import type { FilterField, Filters } from '@najimu/ui/preact';

import type { Filter } from '../bi/query.ts';
import type { Value } from '../bi/table.ts';

type Bar = Filters[string];
const idOf = (value: Value): string => JSON.stringify(value);

/** 欄 1 つに入る形なら、その形。入らなければ null */
function toField({ filter: kind }: FilterField, own: readonly Filter[]): Bar | null {
  const [first] = own;
  if (first === undefined) return null;
  if (typeof kind !== 'string') {
    if (own.length > 1) return null;
    if (first.is === 'in') return { values: first.value.map(idOf) };
    return first.is === 'eq' ? { values: [idOf(first.value)] } : null;
  }
  if (kind === 'text')
    return own.length === 1 && first.is === 'has' && typeof first.value === 'string'
      ? { text: first.value }
      : null;
  if (kind !== 'number' || own.length > 2) return null;
  const min = own.filter(({ is }) => is === 'over');
  const max = own.filter(({ is }) => is === 'under');
  if (min.length > 1 || max.length > 1 || min.length + max.length < own.length) return null;
  const [low, high] = [min[0]?.value, max[0]?.value];
  return {
    ...(typeof low === 'number' ? { min: low } : {}),
    ...(typeof high === 'number' ? { max: high } : {}),
  };
}
/** others は、欄では書けない条件。消さずに残す */
export function toBar(
  filters: readonly Filter[],
  fields: readonly FilterField[],
): { bar: Record<string, Bar>; others: Filter[] } {
  const bar: Record<string, Bar> = {};
  const others: Filter[] = [];
  Map.groupBy(filters, ({ column }) => column).forEach((own, column) => {
    const field = fields.find(({ id }) => id === column);
    const made = field === undefined ? null : toField(field, own);
    if (made === null) others.push(...own);
    else bar[column] = made;
  });
  return { bar, others };
}

/** 選ぶ欄の id は、値を JSON にしたもの */
function valueOf(id: string): Value {
  const value: unknown = JSON.parse(id);
  return typeof value === 'string' || typeof value === 'boolean' || typeof value === 'number'
    ? value
    : null;
}
export function fromBar(filters: Filters): Filter[] {
  return Object.entries(filters).flatMap(([id, filter]): Filter[] => {
    if ('values' in filter)
      return filter.values.length === 0
        ? []
        : [{ column: id, is: 'in', value: filter.values.map(valueOf) }];
    if ('text' in filter)
      return filter.text.trim() === '' ? [] : [{ column: id, is: 'has', value: filter.text }];
    const { min, max } = 'min' in filter || 'max' in filter ? filter : {};
    return [
      ...(min === undefined ? [] : [{ column: id, is: 'over' as const, value: min }]),
      ...(max === undefined ? [] : [{ column: id, is: 'under' as const, value: max }]),
    ];
  });
}
