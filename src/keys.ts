/** 自分で書いた表のキーを、型を付けて取り出す。 */

/** 型に無いキーは入っていない、自分で書いた表にだけ使う。外から読んだ JSON には使わない */
export const keysOf = <K extends string>(table: Readonly<Record<K, unknown>>): K[] =>
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- 使う側が自分で書いた表なので、型に無いキーは無い
  Object.keys(table) as K[];
