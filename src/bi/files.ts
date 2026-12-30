/** パネルの中身を、表計算やほかのプログラムで開ける文字にする。数字は丸めずに、時刻は ISO 8601 で書く。 */
import { stamp } from '../time.ts';
import type { Answer } from './answer.ts';
import type { Column, Table, Value } from './table.ts';

/** 見出しと行だけの表。答えも元の行も、いったんこれにする */
export type Sheet = { head: string[]; rows: Value[][] };

const headOf = ({ title, unit }: Column): string =>
  unit === undefined || unit === '' ? title : `${title}（${unit}）`;
/** 時刻の列の数字を、読める時刻にする */
const written = (value: Value, column: Column | null | undefined, tz: number): Value =>
  column?.type === 'time' && typeof value === 'number' ? stamp(value, tz) : value;

export function sheetOf(answer: Answer, tz: number, name: string): Sheet {
  const { by, groups, series, unit } = answer;
  const column = (label: string): string => headOf({ id: '', title: label, type: 'number', unit });
  return {
    head: [
      ...(by === null ? [] : [by.title]),
      ...series.map(({ label }) => column(series.length === 1 ? name : label)),
    ],
    rows: groups.map(({ value, label }, i) => [
      ...(by === null ? [] : [by.type === 'time' ? written(value, by, tz) : label]),
      ...series.map(({ values }) => values[i] ?? null),
    ]),
  };
}

/** 答えに使った、元の行。同じ行が 2 つのまとまりに入ることもあるので、1 回だけ書く */
export const usedRows = ({ series }: Answer): number[] =>
  [...new Set(series.flatMap(({ rows, before }) => (before === true ? [] : rows.flat())))].toSorted(
    (a, b) => a - b,
  );

export const rawSheet = (
  { columns, rows }: Pick<Table, 'columns' | 'rows'>,
  picked: readonly number[],
  tz: number,
): Sheet => ({
  head: columns.map(headOf),
  rows: picked.flatMap((i) => {
    const row = rows[i];
    return row === undefined
      ? []
      : [columns.map((column, at) => written(row[at] ?? null, column, tz))];
  }),
});

/** 表計算ソフトは、= などで始まる文字を式として動かす。PR の題名などは他人が書けるので、文字のままにする */
const plain = (text: string): string => (/^[=+\-@\t\r]/u.test(text) ? `'${text}` : text);
const textOf = (value: Value): string =>
  value === null ? '' : typeof value === 'string' ? plain(value) : String(value);
const quoted = (text: string): string =>
  /[",\r\n]/u.test(text) ? `"${text.replaceAll('"', '""')}"` : text;

/** 先頭の印（BOM）が無いと、Excel で日本語が化ける */
export const csvOf = ({ head, rows }: Sheet): string =>
  `\uFEFF${[head, ...rows].map((row) => row.map((one) => quoted(textOf(one))).join(',')).join('\r\n')}\r\n`;
/** 表計算ソフトにそのまま貼れる形。タブと改行は、列と行の区切りなので空白にする */
export const tsvOf = ({ head, rows }: Sheet): string =>
  [head, ...rows]
    .map((row) => row.map((one) => textOf(one).replaceAll(/[\t\r\n]+/gu, ' ')).join('\t'))
    .join('\n');
const markdownLine = (cells: readonly Value[]): string =>
  `| ${cells
    .map((one) =>
      (one === null ? '' : String(one)).replaceAll(/\s+/gu, ' ').replaceAll('|', String.raw`\|`),
    )
    .join(' | ')} |`;
/** Markdown の表。Issue や PR に貼る */
export const markdownOf = ({ head, rows }: Sheet): string =>
  [markdownLine(head), markdownLine(head.map(() => '---')), ...rows.map(markdownLine)].join('\n');
/** 同じ見出しが 2 つあっても値が消えないように、行は並びのまま書く */
export const jsonOf = (title: string, { head, rows }: Sheet): string =>
  `${JSON.stringify({ title, columns: head, rows }, null, 2)}\n`;

/** 保存するときの名前。使えない文字は _ にする */
export const fileName = (title: string, end: string): string =>
  `${
    title
      .replaceAll(/[\\/:*?"<>|\s]+/gu, '_')
      .replaceAll(/^[._]+|_+$/gu, '')
      .slice(0, 60) || 'sodatsu'
  }.${end}`;
