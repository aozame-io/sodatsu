/** 文章のパネル。書いた文字を、そのまま出す。 */
import { Muted } from '@najimu/ui/preact';

export function TextPanel({ text }: { text: string }) {
  return text.trim() === '' ? <Muted>まだ何も書いていない</Muted> : <p>{text}</p>;
}
