/** 使う人が置いたファイル（CSV、TSV、JSON）を、ボードで使う表にする。どの道具から来たかは知らない。 */
import { readFile } from 'node:fs/promises';

import { type Column, OWN, type Table, type Value } from '../bi/table.ts';
import { UsageError } from '../errors.ts';
import { rec } from '../json.ts';
import { HOUR } from '../time.ts';

type Type = Column['type'];
export type OwnTable = {
  /** 前に file: を付けたものを、ボードのパネルが指す。あとから変えると、残してあるパネルが読めなくなる */
  id: string;
  /** 画面に出す名前。省くと id */
  title?: string;
  /** 1 行が何か。省くと「自分で置いたファイル」 */
  about?: string;
  /** CSV、TSV、JSON の配列、JSON Lines。UTF-8 */
  file: string;
  /** 期間で絞る時刻の列。省くと、時刻の列が 1 つだけならそれ。null なら、期間で絞らない「いまの状態」の表 */
  time?: string | null;
  /** 列ごとの、画面に出す名前、単位、種類。省いたものは中身から決める */
  columns?: Readonly<Record<string, { title?: string; unit?: string; type?: Type }>>;
};

const TYPES: readonly Type[] = ['text', 'number', 'time', 'flag'];
const MOST_COLUMNS = 100;
/** まとめのページで、先頭にリポジトリの列を足す。同じ id が 2 つになるので避ける */
const TAKEN = 'repo';

/** CSV か TSV の行。引用符の中の区切りと改行は、文字として読む */
export function cellsOf(text: string, mark: ',' | '\t'): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let isQuoted = false;
  const endCell = (): void => {
    row.push(cell);
    cell = '';
  };
  const endRow = (): void => {
    endCell();
    if (row.length > 1 || row[0] !== '') rows.push(row);
    row = [];
  };
  // oxlint-disable-next-line no-restricted-syntax -- 引用符の中かどうかを持ちながら、1 文字ずつ進む
  for (let i = 0; i < text.length; i += 1) {
    const letter = text[i] ?? '';
    if (isQuoted) {
      if (letter !== '"') cell += letter;
      else if (text[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else isQuoted = false;
    } else if (letter === '"' && cell === '') isQuoted = true;
    else if (letter === mark) endCell();
    else if (letter === '\n') endRow();
    else if (letter !== '\r' || text[i + 1] !== '\n') cell += letter;
  }
  if (isQuoted) throw new Error('引用符（"）が閉じていない');
  endRow();
  return rows;
}

/** 見出しと行。JSON では、どれかの行にある名前を全部、出てきた順に列にする */
type Raw = { heads: string[]; rows: (string | number | boolean | null)[][] };
const plain = (value: unknown): string | number | boolean | null =>
  typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
    ? value
    : null;
function rawOf(text: string, file: string): Raw {
  const body = text.replace(/^\uFEFF/u, '').trim();
  if (/^[[{]/u.test(body)) {
    let given: unknown;
    try {
      given = body.startsWith('[')
        ? JSON.parse(body)
        : body
            .split(/\r?\n/u)
            .filter((line) => line.trim() !== '')
            .map((line): unknown => JSON.parse(line));
    } catch {
      throw new Error('JSON の配列でも JSON Lines でもない');
    }
    const all = (Array.isArray(given) ? given : []).map(rec);
    const heads = [...new Set(all.flatMap((row) => Object.keys(row)))];
    return { heads, rows: all.map((row) => heads.map((head) => plain(row[head]))) };
  }
  const [first = [], ...rows] = cellsOf(body, /\.tsv$/iu.test(file) ? '\t' : ',');
  const heads = first.map((head) => head.trim());
  const odd = rows.findIndex((row) => row.length > heads.length);
  if (odd !== -1)
    throw new Error(
      `見出しを除いた ${odd + 1} 行目の列が、見出しより多い。区切りや引用符を確かめる`,
    );
  return { heads, rows: rows.map((row) => heads.map((_, i) => row[i] ?? null)) };
}

/** 012 のように 0 から始まるものは、番号や記号とみなして数にしない */
const NUMBER = /^[+-]?(?:0|[1-9]\d*|[1-9]\d{0,2}(?:,\d{3})+)(?:\.\d+)?(?:e[+-]?\d+)?$/iu;
const TIME =
  /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?\s*(Z|[+-]\d{2}:?\d{2})?)?$/u;
/** ずれが書いてなければ、tz の土地の時刻として読む */
function timeOf(text: string, tz: number): number | null {
  const match = TIME.exec(text);
  if (match === null) return null;
  const [y, m, d, hour, minute, second] = match
    .slice(1, 7)
    .map((part: string | undefined) => Number(part ?? 0));
  const zone = match[7];
  if (y === undefined || m === undefined || d === undefined) return null;
  const at = Date.UTC(y, m - 1, d, hour, minute, second);
  // 2 月 30 日や 25 時を、次の日に送らない
  const back = new Date(at);
  if (back.getUTCMonth() !== m - 1 || back.getUTCDate() !== d || (minute ?? 0) > 59) return null;
  if (zone === undefined) return at - tz * HOUR;
  if (zone === 'Z') return at;
  const [, sign, hours, minutes] = /^([+-])(\d{2}):?(\d{2})$/u.exec(zone) ?? [];
  const off = (Number(hours) + Number(minutes) / 60) * HOUR;
  return sign === '-' ? at + off : at - off;
}

/** その種類として読んだ値。読めなければ null */
function readAs(type: Type, value: string | number | boolean | null, tz: number): Value {
  if (value === null || value === '') return null;
  const text = String(value).trim();
  if (type === 'text') return text;
  if (type === 'flag') return /^true$/iu.test(text) ? true : /^false$/iu.test(text) ? false : null;
  if (type === 'time') return timeOf(text, tz);
  if (typeof value === 'number') return value;
  return NUMBER.test(text) ? Number(text.replaceAll(',', '')) : null;
}
/** 空でない値が全部そう読める種類。無ければ文字 */
function typeOf(values: readonly (string | number | boolean | null)[], tz: number): Type {
  const filled = values.filter((value) => value !== null && String(value).trim() !== '');
  if (filled.length === 0) return 'text';
  return (
    (['flag', 'number', 'time'] as const).find((type) =>
      filled.every((value) => readAs(type, value, tz) !== null),
    ) ?? 'text'
  );
}

const idOf = (head: string): string => (head === TAKEN ? `${TAKEN}-in-file` : head);

/** 中身を表にする。lost は、書いてある種類として読めず、空にした値の数 */
export function tableOf(
  text: string,
  { id, title, about, file, time, columns: given = {} }: OwnTable,
  tz: number,
): { table: Table; lost: number } {
  const { heads, rows } = rawOf(text, file);
  if (heads.length === 0) throw new Error('列が 1 つも無い');
  if (heads.length > MOST_COLUMNS) throw new Error(`列は ${MOST_COLUMNS} 個までにする`);
  if (heads.includes('')) throw new Error(`${heads.indexOf('') + 1} 列目の見出しが空`);
  if (new Set(heads).size < heads.length) throw new Error('同じ見出しの列が 2 つある');
  const missing = [...Object.keys(given), ...(typeof time === 'string' ? [time] : [])].find(
    (name) => !heads.includes(name),
  );
  if (missing !== undefined) throw new Error('設定に書いた列が、ファイルに無い');
  const wrong = Object.values(given).find(
    ({ type }) => type !== undefined && !TYPES.includes(type),
  );
  if (wrong !== undefined) throw new Error(`列の type は ${TYPES.join('、')} のどれかにする`);

  const columns = heads.map((head, i): Column => {
    const own = given[head];
    return {
      id: idOf(head),
      title: own?.title ?? head,
      type:
        own?.type ??
        (head === time
          ? 'time'
          : typeOf(
              rows.map((row) => row[i] ?? null),
              tz,
            )),
      ...(own?.unit === undefined ? {} : { unit: own.unit }),
    };
  });
  let lost = 0;
  const values = rows.map((row) =>
    columns.map(({ type }, i): Value => {
      const raw = row[i] ?? null;
      const value = readAs(type, raw, tz);
      if (value === null && raw !== null && String(raw).trim() !== '') lost += 1;
      return value;
    }),
  );
  const times = columns.filter(({ type }) => type === 'time');
  const chosen =
    time === undefined
      ? times.length === 1
        ? times[0]
        : undefined
      : columns.find((column) => time !== null && column.id === idOf(time));
  if (chosen !== undefined && chosen.type !== 'time')
    throw new Error('time に書いた列の種類が、時刻ではない');
  // 押すと開くので、Web のページを指すものだけにする
  const link = columns.find((_, i) => {
    const filled = values.flatMap((row) => row[i] ?? []);
    return filled.length > 0 && filled.every((one) => /^https?:\/\//iu.test(String(one)));
  });
  return {
    table: {
      id: `${OWN}${id}`,
      title: title ?? id,
      about: about ?? '自分で置いたファイルの 1 行。',
      columns,
      ...(chosen === undefined ? {} : { time: chosen.id }),
      ...(link === undefined ? {} : { link: link.id }),
      rows: values,
    },
    lost,
  };
}

/** 設定の tables を読む。公開される CI のログに出ることがあるので、名前と中身は書かず、順番で伝える */
export async function readOwnTables(
  tables: readonly OwnTable[],
  tz: number,
  where: string,
): Promise<{ tables: Table[]; notes: string[] }> {
  const read = await Promise.all(
    tables.map(async (own, i) => {
      const name = `${where} の tables の ${i + 1} 番目`;
      if (!/^[\w-]{1,60}$/u.test(own.id))
        throw new UsageError(`${name}の id は、英数字と - と _ だけ、60 文字までにする`);
      const text = await readFile(own.file, 'utf8').catch(() => {
        throw new UsageError(`${name}のファイルを開けない`);
      });
      try {
        const { table, lost } = tableOf(text, own, tz);
        return {
          table,
          notes:
            lost === 0
              ? []
              : [
                  `自分で置いた表「${table.title}」の ${lost.toLocaleString('ja-JP')} 個の値は、設定に書いた種類として読めないので、空にしている。`,
                ],
        };
      } catch (error) {
        throw new UsageError(`${name}を読めない。${error instanceof Error ? error.message : ''}`);
      }
    }),
  );
  const ids = tables.map(({ id }) => id);
  if (new Set(ids).size < ids.length)
    throw new UsageError(`${where} の tables に、同じ id が 2 つある`);
  return { tables: read.map(({ table }) => table), notes: read.flatMap(({ notes }) => notes) };
}
