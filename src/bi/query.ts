/** 問い合わせ。表のどの行を、何ごとに分けて、どう数えるか。設定ファイルにも、ブラウザの中にもこの形で残る。 */
import { rec } from '../json.ts';
import type { Value } from './table.ts';

const HOWS = ['count', 'sum', 'mean', 'median', 'p75', 'p90', 'min', 'max', 'share'] as const;
const TESTS = ['eq', 'not', 'over', 'under', 'has'] as const;
/** share は、はい・いいえの列で「はい」の割合。count のほかは column が要る */
export type Measure = { how: (typeof HOWS)[number]; column?: string };
/** over は以上、under は以下、has は文字を含む */
export type Filter = { column: string; is: (typeof TESTS)[number]; value: Value };
export type Query = {
  table: string;
  measure: Measure;
  /** 何ごとに分けるか。省くと、全部で 1 つの数字 */
  by?: string;
  /** さらに分けて、色や線を分ける列 */
  split?: string;
  filters?: readonly Filter[];
  /** 時刻ごとでないときに、上から何個まで出すか */
  limit?: number;
};

function text(value: unknown, name: string): string {
  if (typeof value !== 'string' || value === '') throw new Error(`query の ${name} を文字で書く`);
  return value;
}
function oneOf<T extends string>(value: unknown, all: readonly T[], name: string): T {
  const found = all.find((one) => one === value);
  if (found === undefined) throw new Error(`query の ${name} は ${all.join('、')} のどれかにする`);
  return found;
}
const isValue = (value: unknown): value is Value =>
  value === null || ['string', 'number', 'boolean'].includes(typeof value);

/** where は、間違いを知らせる文に書く場所の名前 */
export function readFilters(input: unknown, where: string): Filter[] {
  if (!Array.isArray(input)) throw new Error(`${where} の filters は [ ] で囲む`);
  return input.map((one: unknown): Filter => {
    const { column, is, value } = rec(one);
    if (!isValue(value)) throw new Error(`${where} の filters の value は、値を 1 つ書く`);
    return {
      column: text(column, 'filters の column'),
      is: oneOf(is, TESTS, 'filters の is'),
      value,
    };
  });
}

/** 形だけを確かめる。表や列があるかは、レポートごとに違うので、数えるときに見る */
export function readQuery(input: unknown): Query {
  const { table, measure, by, split, filters = [], limit } = rec(input);
  const { how, column } = rec(measure ?? { how: 'count' });
  const chosen = oneOf(how, HOWS, 'measure の how');
  const read = readFilters(filters, 'query');
  if (limit !== undefined && !(typeof limit === 'number' && limit >= 1 && limit <= 100))
    throw new Error('query の limit は 1 から 100 までの数字にする');
  return {
    table: text(table, 'table'),
    measure:
      chosen === 'count'
        ? { how: chosen }
        : { how: chosen, column: text(column, 'measure の column') },
    ...(by === undefined ? {} : { by: text(by, 'by') }),
    ...(split === undefined ? {} : { split: text(split, 'split') }),
    ...(read.length === 0 ? {} : { filters: read }),
    ...(typeof limit === 'number' ? { limit } : {}),
  };
}
