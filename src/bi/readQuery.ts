/** 設定ファイルやブラウザに残した問い合わせを確かめる。表に合うかは、答えを出すときに分かる。 */
import { rec } from '../json.ts';
import { FORMULA_LIMIT } from './formula.ts';
import {
  COMPARES,
  EVERIES,
  type Field,
  type Filter,
  HOWS,
  type Join,
  type Measure,
  ORDERS,
  type Query,
  AFTERS,
} from './query.ts';
import type { Value } from './table.ts';

const MOST_LIMIT = 200;
const MOST_ITEMS = 20;
const keysOf = (value: unknown, name: string, keys: readonly string[]) => {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw new Error(`${name} は { } で囲む`);
  const given = rec(value);
  const unknown = Object.keys(given).find((key) => !keys.some((one) => one === key));
  if (unknown !== undefined) throw new Error(`${name} に「${unknown}」という設定は無い`);
  return given;
};
const text = (value: unknown, name: string): string => {
  if (typeof value !== 'string' || value === '' || value.length > FORMULA_LIMIT)
    throw new Error(`${name} は、空でない文字にする`);
  return value;
};
const oneOf = <T extends string>(value: unknown, all: readonly T[], name: string): T => {
  const found = all.find((one) => one === value);
  if (found === undefined)
    throw new Error(`${name} の「${String(value)}」は無い。あるもの: ${all.join('、')}`);
  return found;
};
const listOf = <T>(value: unknown, name: string, read: (one: unknown) => T): T[] => {
  if (!Array.isArray(value)) throw new Error(`${name} は [ ] で囲んだ一覧にする`);
  if (value.length > MOST_ITEMS) throw new Error(`${name} は ${MOST_ITEMS} 個までにする`);
  return value.map((one: unknown) => read(one));
};
const isValue = (value: unknown): value is Value =>
  value === null ||
  typeof value === 'string' ||
  typeof value === 'boolean' ||
  (typeof value === 'number' && Number.isFinite(value));

function readFilter(input: unknown): Filter {
  const { column, is, value } = keysOf(input, 'filters の中', ['column', 'is', 'value']);
  const id = text(column, 'filters の column');
  const how = oneOf(is, COMPARES, 'filters の is');
  if (how === 'empty' || how === 'filled') return { column: id, is: how };
  if (how === 'in') {
    if (!Array.isArray(value) || !value.every(isValue))
      throw new Error('filters の in の value は、値の一覧にする');
    return { column: id, is: how, value };
  }
  if (!isValue(value))
    throw new Error('filters の value は、文字、数、true、false、null のどれかにする');
  return { column: id, is: how, value };
}
/** where は、間違いを知らせる文に書く場所の名前 */
export const readFilters = (input: unknown, where: string): Filter[] =>
  listOf(input, `${where} の filters`, readFilter);

function readMeasure(input: unknown): Measure {
  const { how, column, title } = keysOf(input, 'measure', ['how', 'column', 'title']);
  const read = oneOf(how, HOWS, 'measure の how');
  if (read !== 'count' && column === undefined)
    throw new Error(`measure の ${read} には、column が要る`);
  return {
    how: read,
    ...(column === undefined || read === 'count'
      ? {}
      : { column: text(column, 'measure の column') }),
    ...(title === undefined ? {} : { title: text(title, 'measure の title') }),
  };
}
function readField(input: unknown): Field {
  const given = keysOf(input, 'fields の中', ['id', 'title', 'formula', 'unit']);
  const id = text(given['id'], 'fields の id');
  return {
    id,
    title: text(given['title'] ?? id, 'fields の title'),
    formula: text(given['formula'], 'fields の formula'),
    ...(given['unit'] === undefined ? {} : { unit: text(given['unit'], 'fields の unit') }),
  };
}
function readJoin(input: unknown): Join {
  const { table, left, right } = keysOf(input, 'join', ['table', 'left', 'right']);
  return {
    table: text(table, 'join の table'),
    left: text(left, 'join の left'),
    right: text(right, 'join の right'),
  };
}
const KEYS = [
  'table',
  'measure',
  'more',
  'by',
  'every',
  'step',
  'split',
  'filters',
  'fields',
  'join',
  'order',
  'limit',
  'after',
  'compare',
  'time',
] as const;

export function readQuery(input: unknown): Query {
  const given = keysOf(input, 'query', KEYS);
  const { step, limit } = given;
  if (step !== undefined && !(typeof step === 'number' && step > 0 && Number.isFinite(step)))
    throw new Error('query の step は、0 より大きい数にする');
  if (
    limit !== undefined &&
    !(typeof limit === 'number' && Number.isInteger(limit) && limit >= 1 && limit <= MOST_LIMIT)
  )
    throw new Error(`query の limit は 1 から ${MOST_LIMIT} までの数にする`);
  /** 書いてあるときだけ読む */
  const part = <K extends keyof Query>(key: K, read: (value: unknown) => Query[K]) =>
    given[key] === undefined ? {} : { [key]: read(given[key]) };
  return {
    table: text(given['table'], 'query の table'),
    measure: readMeasure(given['measure'] ?? { how: 'count' }),
    ...part('more', (value) => listOf(value, 'more', readMeasure)),
    ...part('by', (value) => text(value, 'query の by')),
    ...part('every', (value) => oneOf(value, EVERIES, 'query の every')),
    ...(step === undefined ? {} : { step }),
    ...part('split', (value) => text(value, 'query の split')),
    ...part('filters', (value) => readFilters(value, 'query')),
    ...part('fields', (value) => listOf(value, 'fields', readField)),
    ...part('join', readJoin),
    ...part('order', (value) => oneOf(value, ORDERS, 'query の order')),
    ...(limit === undefined ? {} : { limit }),
    ...part('after', (value) => oneOf(value, AFTERS, 'query の after')),
    ...(given['compare'] === true ? { compare: true as const } : {}),
    ...part('time', (value) => (value === null ? null : text(value, 'query の time'))),
  };
}
