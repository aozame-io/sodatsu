/** ボードで自分で作るパネル。表への問い合わせ（data:）と、文章（text:）。 */
import { LOOK_IDS, type LookId } from '../bi/look.ts';
import type { Query } from '../bi/query.ts';
import { readQuery } from '../bi/readQuery.ts';
import { rec } from '../json.ts';

/** : の後ろは好きな名前 */
export type OwnId = `data:${string}` | `text:${string}`;
export type Asked = {
  /** data: のパネルが、どの表をどう数えるか */
  query?: Query;
  /** その答えの見せ方。省くと棒 */
  look?: LookId;
  /** 目標の線や並び順など、見せ方ごとの設定。中身は描く側が読む */
  style?: Readonly<Record<string, unknown>>;
  /** text: のパネルの文章 */
  text?: string;
};
export const TEXT_LIMIT = 4000;

export const isOwn = (id: unknown): id is OwnId =>
  typeof id === 'string' && /^(?:data|text):./u.test(id);

export function readAsked(id: string, place: Record<string, unknown>): Asked {
  const kind = isOwn(id) ? id.slice(0, 4) : '';
  const { query, look = 'bar', style, text, title } = place;
  const names = { data: ['query', 'look', 'style'], text: ['text'] };
  const wrong = [...names.data, ...names.text].find(
    (name) =>
      place[name] !== undefined &&
      !(kind === 'data' || kind === 'text' ? names[kind] : []).includes(name),
  );
  if (wrong !== undefined) throw new Error(`${id} に ${wrong} は書けない`);
  if (kind === 'text') {
    if (typeof text !== 'string' || text.length > TEXT_LIMIT)
      throw new Error(`${id} の text は ${TEXT_LIMIT} 文字までの文字にする`);
    return { text };
  }
  if (kind !== 'data') return {};
  if (title === undefined) throw new Error(`${id} には title が要る`);
  const chosen = LOOK_IDS.find((one) => one === look);
  if (chosen === undefined)
    throw new Error(`${id} の look「${String(look)}」は無い。あるもの: ${LOOK_IDS.join('、')}`);
  return {
    query: readQuery(query),
    look: chosen,
    ...(style === undefined ? {} : { style: rec(style) }),
  };
}
