import { lackOf } from '../period.ts';
import type { Screen } from '../view/screen.ts';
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
  { pace, wait, able }: Summary,
  { first, tz }: Screen,
  { limits }: View,
  { name, before, prev }: Term,
): string {
  const lack = lackOf(prev, first, tz, before);
  const hint = able === null ? '' : `${spanName(able)}にすると比べられる。`;
  if (lack !== '') return `${lack}${hint}`;
  if (pace !== 'unknown') return `${name}と、${before}で、PR を開いてからマージまでを比べた。`;
  return `マージした PR は、${name}が ${wait.last.count}本、${before}が ${wait.prev.count}本。どちらも ${limits.count}本ないと比べない。${hint}`;
}

/** 日付で選んだ期間のとき、書き出してある節の数字がいつのものか */
export const byDays = (hours: number): string =>
  `日付で選んだ期間では数え直せないので、直近${spanName(hours)}の数字を出している。`;
