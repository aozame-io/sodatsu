/** 問い合わせに答える。絞る、分ける、数える、の順。画面のことは知らない。 */
import { sum } from '../math.ts';
import { inside } from '../period.ts';
import type { Term } from '../view/term.ts';
import { applied } from './after.ts';
import { filtersFor, passerOf } from './filter.ts';
import { type Grouping, groupingOf, labelOf } from './groups.ts';
import { type Meter, meterOf } from './measure.ts';
import { prepare } from './prepare.ts';
import type { Filter, Query } from './query.ts';
import { type Column, lackIn, type Table, type Value } from './table.ts';

export type Group = {
  value: Value;
  label: string;
  /** 時刻と数の区切りの、終わり。この値は入らない */
  to?: number;
  /** 上限からあふれた組をまとめたもの */
  rest?: true;
};
export type Series = {
  label: string;
  values: (number | null)[];
  /** 組ごとの、元の行の番号（answer.from.rows の何行目か）。掘り下げに使う */
  rows: number[][];
  /** 系列で単位が違うとき */
  unit?: string;
  /** その前の期間の系列 */
  before?: true;
  /** split で分けたときの値 */
  value?: Value;
};
export type Answer = {
  unit: string;
  /** 何ごとに分けたか。分けていなければ null */
  by: Column | null;
  groups: Group[];
  series: Series[];
  /** 絞り込みと期間に合った行の数。分けたあとの上限には関係しない */
  count: number;
  /** 結びつけと計算の項目を足した後の表 */
  from: Table;
  /** 読むときの注意 */
  notes: string[];
};

/** どの期間で、どこまでを数えるか */
export type Asking = {
  term: Pick<Term, 'last' | 'prev' | 'before' | 'bars'>;
  tz: number;
  /** まとめのページで、1 つのリポジトリだけを見る */
  repo?: string;
  /** ボード全体の絞り込み。同じ列のある表にだけ効く */
  filters?: readonly Filter[];
  /** データの始まり。その前の期間がこれより前にかかるなら、比べない */
  since?: number;
  /** 問い合わせが比べていなくても、比べられるなら、その前の期間の系列を足す。組と注意は変えない */
  beside?: true;
};
/** 大きさで並べる組の、省いたときの上限 */
const MOST_GROUPS = 20;
/** 色で見分けられる系列の数。あふれた分は「その他」になる（グラフの部品が灰色にする） */
const MOST_SERIES = 7;
const OTHERS = 'その他';
const ALL: Grouping = {
  groups: [{ value: null, label: '' }],
  ordered: true,
  placeOf: () => 0,
};

const columnOf = ({ columns, title }: Table, id: string): { column: Column; index: number } => {
  const index = columns.findIndex((one) => one.id === id);
  const column = columns[index];
  if (column === undefined) throw new Error(`「${title}」に「${id}」という列は無い`);
  return { column, index };
};
/** 組ごとに、入る行を集める */
function placed(
  rows: readonly number[],
  length: number,
  placeOf: (row: number) => number | undefined,
) {
  const lists = Array.from({ length }, (): number[] => []);
  rows.forEach((row) => {
    const place = placeOf(row);
    if (place !== undefined) lists[place]?.push(row);
  });
  return lists;
}

type Line = Omit<Series, 'values'> & { meter: Meter };

export function answer(tables: readonly Table[], query: Query, context: Asking): Answer {
  const { term, tz, repo, filters = [], since, beside } = context;
  const { table, sameFor, notes } = prepare(tables, query, tz);
  const cell = (row: number, column: number): Value => table.rows[row]?.[column] ?? null;
  const passes = passerOf(table, [
    ...(query.filters ?? []),
    ...filtersFor(table, [
      ...filters,
      ...(repo === undefined ? [] : [{ column: 'repo', is: 'eq' as const, value: repo }]),
    ]),
  ]);
  const matched = table.rows.flatMap((row, i) => (passes(row) ? [i] : []));

  const timeId = query.time === undefined ? table.time : (query.time ?? undefined);
  const time = timeId === undefined ? null : columnOf(table, timeId);
  if (time !== null && time.column.type !== 'time')
    throw new Error(`「${time.column.title}」は時刻の列ではないので、期間で絞れない`);
  const during = (span: Term['last']): number[] =>
    time === null
      ? matched
      : matched.filter((row) => {
          const at = cell(row, time.index);
          return typeof at === 'number' && inside(at, span);
        });
  const now = during(term.last);
  /** 行が多すぎて切った表なら、残した行の始まり */
  const kept = timeId === table.time ? (table.lack?.from ?? 0) : 0;
  const start = Math.max(since ?? 0, kept);
  const lacks = start - term.prev[0] > (term.prev[1] - term.prev[0]) / 10;
  if (query.compare === true && time !== null && lacks)
    notes.push(`${term.before}のデータがそろっていないので、比べていない`);

  const lost = lackIn(table, timeId, term.last[0]);
  if (lost !== '') notes.push(lost);

  const by = query.by === undefined ? null : columnOf(table, query.by);
  const isTerm = by !== null && by.index === time?.index;
  // 期間とは別の時刻で分けた組は、前の期間と重ならない。割合は、いまの組だけでは全体が分からない
  const fits =
    beside === true &&
    query.split === undefined &&
    query.after !== 'part' &&
    (isTerm || by?.column.type !== 'time');
  const before =
    (query.compare === true || fits) && time !== null && !lacks ? during(term.prev) : null;
  const grouping =
    by === null
      ? ALL
      : groupingOf(
          by.column,
          // 時刻のほかは、その前の期間にだけあった組も並べる
          [...now, ...(isTerm || query.compare !== true ? [] : (before ?? []))].map((row) =>
            cell(row, by.index),
          ),
          query,
          tz,
          isTerm ? { span: term.last, bars: term.bars } : undefined,
        );
  const overlaid = query.every === 'weekday' || query.every === 'clock';
  const shift = isTerm && !overlaid ? term.last[0] - term.prev[0] : 0;
  const cellsOf = (rows: readonly number[], add = 0): number[][] =>
    placed(rows, grouping.groups.length, (row) => {
      const value = by === null ? null : cell(row, by.index);
      return grouping.placeOf(typeof value === 'number' ? value + add : value);
    });

  const meters = [query.measure, ...(query.more ?? [])].map((measure) =>
    meterOf(measure, table.columns, cell, sameFor),
  );
  const [main] = meters;
  if (main === undefined) throw new Error('数える項目が無い');
  if (query.split !== undefined && meters.length > 1)
    throw new Error('系列に分けるときは、数える項目を 1 つにする');
  const lines =
    query.split === undefined
      ? meters.flatMap((meter): Line[] => [
          { label: meter.title, unit: meter.unit, meter, rows: cellsOf(now) },
          ...(before === null
            ? []
            : [
                {
                  label: meters.length === 1 ? term.before : `${meter.title}（${term.before}）`,
                  unit: meter.unit,
                  before: true as const,
                  meter,
                  rows: cellsOf(before, shift),
                },
              ]),
        ])
      : splitLines(columnOf(table, query.split), now, main);

  const { groups, picks } = ranked(grouping, lines, query);
  const series = lines.map(({ meter, rows, ...line }): Series => {
    const lists = picks.map((places) => places.flatMap((place) => rows[place] ?? []));
    return {
      ...line,
      rows: lists,
      values: lists.map((list) => (list.length === 0 ? meter.empty : meter.of(list))),
    };
  });
  const [first] = lines;
  const additive = [query.measure, ...(query.more ?? [])].every(
    ({ how }) => how === 'count' || how === 'sum',
  );
  if ((query.after === 'part' || query.after === 'running') && !additive)
    throw new Error('割合と累計は、件数か合計でだけ出せる');
  const done =
    query.after === undefined ? series : applied(query.after, series, query.split !== undefined);
  return {
    unit: done[0]?.unit ?? first?.meter.unit ?? '',
    by: by?.column ?? null,
    groups,
    series: done,
    count: new Set(now.map(sameFor(-1))).size,
    from: table,
    notes,
  };

  function splitLines(
    split: { column: Column; index: number },
    all: number[],
    meter: Meter,
  ): Line[] {
    const parts = [...Map.groupBy(all, (row) => cell(row, split.index))].toSorted(
      (a, b) => b[1].length - a[1].length,
    );
    // 1 つだけあふれるなら、まとめずにそのまま出す
    const most = parts.length === MOST_SERIES + 1 ? parts.length : MOST_SERIES;
    const line = (label: string, rows: number[]) => ({
      label,
      unit: meter.unit,
      meter,
      rows: cellsOf(rows),
    });
    const rest = parts.slice(most).flatMap(([, rows]) => rows);
    return [
      ...parts
        .slice(0, most)
        .map(([value, rows]) => ({ ...line(labelOf(value, split.column, tz), rows), value })),
      ...(rest.length === 0 ? [] : [line(OTHERS, rest)]),
    ];
  }
}

/** 組を並べ、上限からあふれた分を 1 つにまとめる。picks は、並べた組ごとの、元の組の番号 */
function ranked(
  { groups, ordered }: Grouping,
  lines: readonly Line[],
  { order, limit }: Query,
): { groups: Group[]; picks: number[][] } {
  const places = groups.map((_, i) => i);
  if (ordered && order === undefined) return { groups, picks: places.map((i) => [i]) };
  const isSplit = lines.some(({ value }) => value !== undefined);
  // その前の期間の数は、並べ方に入れない。系列に分けていれば、足した大きさで並べる
  const mine = isSplit ? lines : lines.slice(0, 1);
  const sizes = places.map((i) =>
    sum(
      mine.map(({ meter, rows }) => {
        const list = rows[i] ?? [];
        return list.length === 0 ? 0 : (meter.of(list) ?? 0);
      }),
    ),
  );
  const labels = groups.map(({ label }) => label);
  const sorted = places.toSorted((a, b) =>
    order === 'name'
      ? (labels[a] ?? '').localeCompare(labels[b] ?? '', 'ja', { numeric: true })
      : ((sizes[b] ?? 0) - (sizes[a] ?? 0)) * (order === 'small' ? -1 : 1),
  );
  const most = Math.max(1, limit ?? MOST_GROUPS);
  const [shown, rest] =
    sorted.length <= most + (limit === undefined ? 1 : 0)
      ? [sorted, []]
      : [sorted.slice(0, most), sorted.slice(most)];
  return {
    groups: [
      ...shown.flatMap((i) => groups[i] ?? []),
      ...(rest.length === 0
        ? []
        : [{ value: null, label: `そのほか（${rest.length}）`, rest: true as const }]),
    ],
    picks: [...shown.map((i) => [i]), ...(rest.length === 0 ? [] : [rest])],
  };
}
