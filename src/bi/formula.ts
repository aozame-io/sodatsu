/** 計算の項目の式を読み、1 行ずつ計算する関数にする。文字のまま実行はしない。 */
import { FUNCTIONS, type Kind } from './functions.ts';
import type { Value, Column } from './table.ts';
import { type Token, tokensOf } from './tokens.ts';

export const FORMULA_LIMIT = 500;
type Run = (row: readonly Value[]) => Value;
type Part = { kind: Kind; unit?: string | undefined; run: Run };
export type Formula = {
  type: Kind;
  unit?: string;
  run: Run;
  /** 式の中で読む列の id */
  reads: string[];
};
const KIND_NAMES: Record<Kind, string> = {
  text: '文字',
  number: '数',
  time: '時刻',
  flag: 'はい・いいえ',
};
/** 弱い順。同じ段のものは、左から計算する */
const LEVELS: readonly (readonly string[])[] = [
  ['or'],
  ['and'],
  ['=', '!=', '<', '>', '<=', '>='],
  ['+', '-'],
  ['*', '/', '%'],
];

/** columns は、行の並びと同じ順。式の中では、[名前] か [id] で読む */
export function formulaOf(text: string, columns: readonly Column[], tz: number): Formula {
  if (text.length > FORMULA_LIMIT) throw new Error(`式は ${FORMULA_LIMIT} 文字までにする`);
  const tokens = tokensOf(text);
  const reads = new Set<string>();
  let at = 0;
  let depth = 0;
  const END: Token = { type: 'end', text: '', at: text.length + 1 };
  const peek = (): Token => tokens[at] ?? END;
  const next = (): Token => {
    const token = peek();
    at += 1;
    return token;
  };
  const isMark = (mark: string): boolean => {
    const { type, text: word } = peek();
    return (type === 'mark' || type === 'name') && word === mark;
  };
  const expect = (mark: string): void => {
    const token = next();
    if (token.text !== mark || token.type !== 'mark')
      throw new Error(
        token.type === 'end'
          ? `式の終わりに「${mark}」が足りない`
          : `式の ${token.at} 文字目は、「${token.text}」ではなく「${mark}」にする`,
      );
  };

  function level(index: number): Part {
    const marks = LEVELS[index];
    if (marks === undefined) return one();
    let left = level(index + 1);
    // oxlint-disable-next-line no-restricted-syntax -- 同じ強さの記号が続くあいだ、左から順につなぐ
    while (marks.some(isMark)) {
      const token = next();
      left = pair(token, left, level(index + 1));
    }
    return left;
  }
  function one(): Part {
    depth += 1;
    if (depth > 200) throw new Error('式の入れ子が深すぎる');
    const part = read();
    depth -= 1;
    return part;
  }
  function read(): Part {
    const token = next();
    const { type, text: word } = token;
    if (type === 'number') return { kind: 'number', run: () => Number(word) };
    if (type === 'text') return { kind: 'text', run: () => word };
    if (type === 'column') return column(token);
    if (type === 'mark' && word === '(') {
      const inner = level(0);
      expect(')');
      return inner;
    }
    if (type === 'mark' && word === '-') {
      const value = one();
      need(value, 'number', token);
      return {
        ...value,
        run: (row) => {
          const got = value.run(row);
          return typeof got === 'number' ? -got : null;
        },
      };
    }
    if (type === 'name') {
      if (word === 'true' || word === 'false') return { kind: 'flag', run: () => word === 'true' };
      if (word === 'not') {
        const value = one();
        need(value, 'flag', token);
        return {
          kind: 'flag',
          run: (row) => {
            const got = value.run(row);
            return got === null ? null : got !== true;
          },
        };
      }
      return call(token);
    }
    throw new Error(
      type === 'end' ? '式が途中で終わっている' : `式の ${token.at} 文字目の「${word}」は置けない`,
    );
  }
  function column({ text: name }: Token): Part {
    const index = [
      columns.findIndex(({ id }) => id === name),
      columns.findIndex(({ title }) => title === name),
    ].find((found) => found !== -1);
    const found = index === undefined ? undefined : columns[index];
    if (index === undefined || found === undefined)
      throw new Error(`「${name}」という列は、この表に無い`);
    reads.add(found.id);
    return { kind: found.type, unit: found.unit, run: (row) => row[index] ?? null };
  }
  function call(token: Token): Part {
    const fn = Object.hasOwn(FUNCTIONS, token.text) ? FUNCTIONS[token.text] : undefined;
    if (fn === undefined) throw new Error(`「${token.text}」という関数は無い`);
    expect('(');
    const given = fn.takes.map((kind, i) => {
      if (i > 0) expect(',');
      const part = level(0);
      if (kind !== 'any') need(part, kind, token);
      return part;
    });
    expect(')');
    const [first, second, third] = given;
    if (fn.gives === 'same') {
      const [a, b] = third === undefined ? [first, second] : [second, third];
      if (a?.kind !== b?.kind) throw new Error(`${token.text} の答えは、どちらも同じ種類にする`);
    }
    return {
      kind: fn.gives === 'same' ? (second?.kind ?? 'text') : fn.gives,
      unit: fn.unit ?? (fn.gives === 'same' ? (second?.unit ?? first?.unit) : undefined),
      run: (row) => {
        const values = given.map((part) => part.run(row));
        return fn.empties !== true && values.includes(null) ? null : fn.run(values, tz);
      },
    };
  }

  const whole = level(0);
  const rest = peek();
  if (rest.type !== 'end') throw new Error(`式の ${rest.at} 文字目の「${rest.text}」が余っている`);
  const { kind, unit, run } = whole;
  return { type: kind, ...(unit === undefined ? {} : { unit }), run, reads: [...reads] };
}

function need(part: Part, kind: Kind, { text, at }: Token): void {
  if (part.kind !== kind)
    throw new Error(
      `式の ${at} 文字目の「${text}」には、${KIND_NAMES[part.kind]}ではなく${KIND_NAMES[kind]}を渡す`,
    );
}

/** 2 つの値をつなぐ記号 */
function pair(token: Token, left: Part, right: Part): Part {
  const { text: mark } = token;
  if (mark === 'and' || mark === 'or') {
    need(left, 'flag', token);
    need(right, 'flag', token);
    return {
      kind: 'flag',
      run: (row) =>
        mark === 'and'
          ? left.run(row) === true && right.run(row) === true
          : left.run(row) === true || right.run(row) === true,
    };
  }
  if (LEVELS[2]?.includes(mark) === true) {
    if (left.kind !== right.kind)
      throw new Error(`式の ${token.at} 文字目の「${mark}」は、同じ種類どうしを比べる`);
    if (!['=', '!='].includes(mark) && left.kind !== 'time') need(left, 'number', token);
    return { kind: 'flag', run: (row) => test(mark, left.run(row), right.run(row)) };
  }
  need(left, 'number', token);
  need(right, 'number', token);
  // 単位は、足し引きで両方が同じときと、ただの数を掛けたり割ったりしたときだけ残る
  const kept =
    mark === '+' || mark === '-'
      ? left.unit === right.unit
        ? left.unit
        : undefined
      : right.unit === undefined
        ? left.unit
        : undefined;
  return {
    kind: 'number',
    unit: kept,
    run: (row) => {
      const [a, b] = [left.run(row), right.run(row)];
      if (typeof a !== 'number' || typeof b !== 'number') return null;
      const value = count(mark, a, b);
      return Number.isFinite(value) ? value : null;
    },
  };
}
function test(mark: string, a: Value, b: Value): boolean | null {
  if (mark === '=') return a === b;
  if (mark === '!=') return a !== b;
  if (typeof a !== 'number' || typeof b !== 'number') return null;
  if (mark === '<') return a < b;
  if (mark === '>') return a > b;
  return mark === '<=' ? a <= b : a >= b;
}
function count(mark: string, a: number, b: number): number {
  if (mark === '+') return a + b;
  if (mark === '-') return a - b;
  if (mark === '*') return a * b;
  return mark === '/' ? a / b : a % b;
}
