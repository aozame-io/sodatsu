/** 計算の項目の式を、言葉に切り分ける。 */
export type Token = {
  type: 'number' | 'text' | 'column' | 'name' | 'mark' | 'end';
  text: string;
  /** 何文字目からか。1 から */
  at: number;
};

const SHAPES = new RegExp(
  [
    String.raw`(?<space>\s+)`,
    String.raw`(?<number>\d+(?:\.\d+)?)`,
    `(?<text>"[^"]*"|'[^']*')`,
    String.raw`\[(?<column>[^\]]+)\]`,
    String.raw`(?<name>[a-z][a-zA-Z0-9]*)`,
    String.raw`(?<mark><=|>=|!=|[-+*/%()=<>,])`,
  ].join('|'),
  'uy',
);

export function tokensOf(formula: string): Token[] {
  const tokens: Token[] = [];
  let at = 0;
  // oxlint-disable-next-line no-restricted-syntax -- 前の言葉の終わりから、次の言葉を読む
  while (at < formula.length) {
    SHAPES.lastIndex = at;
    const found = SHAPES.exec(formula);
    if (found === null) throw new Error(`式の ${at + 1} 文字目の「${formula[at]}」が読めない`);
    const { number, text, column, name, mark } = found.groups ?? {};
    const place = at + 1;
    if (number !== undefined) tokens.push({ type: 'number', text: number, at: place });
    if (text !== undefined) tokens.push({ type: 'text', text: text.slice(1, -1), at: place });
    if (column !== undefined) tokens.push({ type: 'column', text: column, at: place });
    if (name !== undefined) tokens.push({ type: 'name', text: name, at: place });
    if (mark !== undefined) tokens.push({ type: 'mark', text: mark, at: place });
    at = SHAPES.lastIndex;
  }
  return [...tokens, { type: 'end', text: '', at: formula.length + 1 }];
}
