/** 「概要」の見出しと、その根拠の言葉。 */
import type { Pace, Summary } from '../view/summary.ts';
import { spanName, type Term } from '../view/term.ts';
import type { View } from '../view/view.ts';

export const PACE: Record<Pace, string> = {
  slower: 'マージまでが、遅くなった',
  faster: 'マージまでが、速くなった',
  same: 'マージまでの速さは、大きく変わっていない',
  unknown: '速くなったかは、まだ比べられない',
};
/** 何を比べたか。比べられないときは、その訳と、比べられる長さ */
export function reason(
  { pace, wait, longer }: Summary,
  { limits }: View,
  { name, before }: Term,
): string {
  if (pace !== 'unknown') return `${name}と、${before}で、PR を開いてからマージまでを比べた。`;
  const hint = longer === null ? '' : `${spanName(longer)}にすると比べられる。`;
  return `マージした PR は、${name}が ${wait.last.count}本、${before}が ${wait.prev.count}本。どちらも ${limits.count}本ないと比べない。${hint}`;
}
