/** 文章のパネルに書ける、Markdown のうちの一部。見出し、箇条書き、番号、引用、コード、太字、リンク。 */
export type Word =
  | { type: 'text'; text: string }
  | { type: 'strong'; text: string }
  | { type: 'code'; text: string }
  | { type: 'link'; text: string; href: string };
export type Block =
  | { type: 'heading'; level: 1 | 2 | 3; words: Word[] }
  | { type: 'paragraph'; lines: Word[][] }
  | { type: 'quote'; lines: Word[][] }
  | { type: 'bullets'; items: Word[][] }
  | { type: 'numbers'; items: Word[][] }
  | { type: 'code'; text: string };

const WORD =
  /`([^`]+)`|\*\*(.+?)\*\*|\[([^\]]+)\]\(([^)\s]+)\)|(https?:\/\/[^\s<>「」（）、。]+)/gu;
/** javascript: などは動かさない。そのときは、書いたままの文字を出す */
const isSafe = (href: string): boolean => /^(?:https?:\/\/|mailto:|#)/iu.test(href);

export function wordsOf(line: string): Word[] {
  const found = [...line.matchAll(WORD)];
  let last = 0;
  const words = found.flatMap((match): Word[] => {
    const [all, code, strong, title, href, bare] = match;
    const before = line.slice(last, match.index);
    last = match.index + all.length;
    const own = ((): Word => {
      if (code !== undefined) return { type: 'code', text: code };
      if (strong !== undefined) return { type: 'strong', text: strong };
      if (bare !== undefined) return { type: 'link', text: bare, href: bare };
      if (title !== undefined && href !== undefined && isSafe(href))
        return { type: 'link', text: title, href };
      return { type: 'text', text: all };
    })();
    return [...(before === '' ? [] : [{ type: 'text', text: before } as const]), own];
  });
  const rest = line.slice(last);
  return rest === '' ? words : [...words, { type: 'text', text: rest }];
}

type Line = { type: Block['type'] | 'blank'; text: string; level?: 1 | 2 | 3 };
function lineOf(text: string): Line {
  if (text.trim() === '') return { type: 'blank', text: '' };
  const heading = /^(#{1,3})\s+(.+)$/u.exec(text);
  if (heading !== null)
    return {
      type: 'heading',
      text: heading[2] ?? '',
      level: heading[1]?.length === 1 ? 1 : heading[1]?.length === 2 ? 2 : 3,
    };
  const [, bullet] = /^\s*[-*]\s+(.+)$/u.exec(text) ?? [];
  if (bullet !== undefined) return { type: 'bullets', text: bullet };
  const [, number] = /^\s*\d+[.)]\s+(.+)$/u.exec(text) ?? [];
  if (number !== undefined) return { type: 'numbers', text: number };
  const [, quote] = /^>\s?(.*)$/u.exec(text) ?? [];
  return quote === undefined ? { type: 'paragraph', text } : { type: 'quote', text: quote };
}

function blocksIn(text: string): Block[] {
  const lines = text.split(/\r?\n/u).map(lineOf);
  // 同じ種類が続く間は、1 つのまとまり
  const runs = lines.reduce<Line[][]>((all, line) => {
    const run = all.at(-1);
    if (run !== undefined && run[0]?.type === line.type && line.type !== 'heading') run.push(line);
    else all.push([line]);
    return all;
  }, []);
  return runs.flatMap((run): Block[] => {
    const [first] = run;
    const words = run.map((line) => wordsOf(line.text));
    if (first === undefined) return [];
    const { type, level = 3 } = first;
    if (type === 'heading') return [{ type, level, words: words[0] ?? [] }];
    if (type === 'bullets' || type === 'numbers') return [{ type, items: words }];
    return type === 'paragraph' || type === 'quote' ? [{ type, lines: words }] : [];
  });
}

/** ``` で囲んだ中は、書いたまま出す。閉じ忘れたら、終わりまでをコードにする */
export const blocksOf = (text: string): Block[] =>
  text.split(/^```.*$/mu).flatMap((part, i): Block[] => {
    if (i % 2 === 0) return blocksIn(part);
    const code = part.replaceAll(/^\r?\n|\r?\n$/gu, '');
    return code === '' ? [] : [{ type: 'code', text: code }];
  });
