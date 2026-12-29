/** 「概要」の見出しと、その根拠の言葉。 */
import { spanName } from '../view/metrics.ts';
import type { Pace, Summary } from '../view/summary.ts';
import type { View } from '../view/view.ts';

export const PACE: Record<Pace, string> = {
  slower: 'マージまでが、遅くなった',
  faster: 'マージまでが、速くなった',
  same: 'マージまでの速さは、大きく変わっていない',
  unknown: '速くなったかは、まだ比べられない',
};
/** 何を比べたか。比べられないときは、その訳と、比べられる長さ */
export function reason({ pace, wait, longer }: Summary, { hours, limits }: View): string {
  const span = spanName(hours);
  if (pace !== 'unknown')
    return `直近${span}と、その前の${span}で、PR を開いてからマージまでを比べた。`;
  const hint = longer === null ? '' : `${spanName(longer)}にすると比べられる。`;
  return `マージした PR は、直近${span}が ${wait.last.count}本、その前の${span}が ${wait.prev.count}本。どちらも ${limits.count}本ないと比べない。${hint}`;
}
