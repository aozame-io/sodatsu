import { lackOf } from '../period.ts';
import type { StallState } from '../plugins/stalls.ts';
import type { Screen } from '../view/screen.ts';
import type { Where } from '../view/spent.ts';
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
/** 何に時間を使ったかの見出し */
export const WHERE: Record<Where['how'], string> = {
  grew: '長くなったのは',
  shrank: '短くなったのは',
  longest: 'いちばん長いのは',
};
/** その状態が何か。記録から分からないことは、分からないと言う */
export const STATE: Record<StallState, string> = {
  'CI が始まる前': 'PR を開いてから、最初の CI が始まるまで。',
  'CI を待っている': 'CI が動いていて、結果を待っている時間。',
  'CI が落ちたまま': 'CI が落ちてから、次の CI が始まるまで。',
  '既定ブランチの CI が落ちたまま': 'PR の CI は落ちていないが、入れる先の CI が落ちている時間。',
  'CI が通った後の待ち':
    'CI は通ったのに、まだマージしていない時間。レビュー待ちか、マージを待っただけかは、記録からは分からない。',
};
