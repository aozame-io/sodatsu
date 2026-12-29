/** 「概要」の見出しと、その根拠の言葉。 */
import type { Compared } from '../view/compare.ts';
import { show, spanName } from '../view/metrics.ts';
import type { Pace, Summary } from '../view/summary.ts';
import type { View } from '../view/view.ts';

export const put = ({ metric }: Compared, value: number | null): string =>
  value === null ? '—' : `${show(value)}${metric.unit}`;

export const PACE: Record<Pace, string> = {
  slower: 'マージまでが、遅くなった',
  faster: 'マージまでが、速くなった',
  same: 'マージまでの速さは、大きく変わっていない',
  unknown: '速くなったかは、まだ比べられない',
};
/** 見出しの根拠を 1 文で */
export function reason({ pace, speed: [wait], longer }: Summary, { hours, limits }: View): string {
  if (wait === undefined) return '';
  const span = spanName(hours);
  if (pace !== 'unknown')
    return `PR を開いてからマージまでの中央値は、直近${span}が ${put(wait, wait.last.value)}、その前の${span}が ${put(wait, wait.prev.value)}。`;
  const hint = longer === null ? '' : `${spanName(longer)}にすると比べられる。`;
  return `マージした PR は、直近${span}が ${wait.last.count}本、その前の${span}が ${wait.prev.count}本。どちらも ${limits.count}本ないと比べない。${hint}`;
}
