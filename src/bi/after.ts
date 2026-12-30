/** 組ごとの数を出した後の計算。 */
import { percent, round1, sum } from '../math.ts';
import type { Series } from './answer.ts';
import type { After } from './query.ts';

type Values = Series['values'];
const known = (values: Values): number[] => values.filter((value) => value !== null);

function running(values: Values): Values {
  let total = 0;
  return values.map((value) => {
    total += value ?? 0;
    return round1(total);
  });
}
const moving = (values: Values): Values =>
  values.map((_, i) => {
    const near = known(values.slice(Math.max(0, i - 2), i + 1));
    return near.length === 0 ? null : round1(sum(near) / near.length);
  });
const change = (values: Values): Values =>
  values.map((value, i) => {
    const before = values[i - 1];
    return value === null || before === undefined || before === null
      ? null
      : round1(value - before);
  });

/** split は、系列に分けているか。分けていれば、割合は組の中での割合にする */
export function applied(after: After, series: readonly Series[], split: boolean): Series[] {
  if (after !== 'part') {
    const run = { running, moving, change }[after];
    return series.map((one) => ({ ...one, values: run(one.values) }));
  }
  return series.map((one) => ({
    ...one,
    unit: '%',
    values: one.values.map((value, i) =>
      value === null
        ? null
        : percent(
            value,
            sum(known(split ? series.map(({ values }) => values[i] ?? null) : one.values)),
          ),
    ),
  }));
}
