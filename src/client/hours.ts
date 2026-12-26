/** 既定ブランチが赤かった時間。 */
import type { Rows } from '../view/rows.ts';

type Red = { from: number; to: number };

/** from から to までの間に赤かった区間。いまも赤いものは、now までにする */
export const redIn = ({ red, now }: Pick<Rows, 'red' | 'now'>, from: number, to: number): Red[] =>
  red
    .map((one) => ({ from: Math.max(one.from, from), to: Math.min(one.to ?? now, to, now) }))
    .filter((one) => one.from < one.to);

/** どれかが赤かった分。いくつものリポジトリが同時に赤くても、二重には数えない */
export function redMinutes(red: readonly Red[]): number {
  let [sum, end] = [0, -Infinity];
  // oxlint-disable-next-line no-restricted-syntax -- 重なりを除くため、ここまでの終わりを持って進む
  for (const { from, to } of red.toSorted((a, b) => a.from - b.from)) {
    sum += Math.max(0, to - Math.max(from, end));
    end = Math.max(end, to);
  }
  return Math.round(sum / 60_000);
}
