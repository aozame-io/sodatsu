/** 選んだ期間の行と、既定ブランチの CI が落ちていた時間。 */
import { inside, type Span } from '../period.ts';
import { type Bucket, DAY } from '../time.ts';
import type { Rows } from '../view/rows.ts';

/** 1 行に何をまとめるか。1 行が細かすぎると、何も無い行ばかりになる */
export function unitOf([from, to]: Span): Bucket {
  const days = (to - from) / DAY;
  if (days <= 1) return 'hour';
  return days <= 60 ? 'day' : 'week';
}

/** その期間に入った PR、直接入れた変更、リリース */
export const rowsDuring = (
  rows: Rows,
  span: Span,
): Pick<Rows, 'pulls' | 'direct' | 'releases'> => ({
  pulls: rows.pulls.filter(({ merged }) => inside(merged, span)),
  direct: rows.direct.filter(({ at }) => inside(at, span)),
  releases: rows.releases.filter(({ at }) => inside(at, span)),
});

type Red = { from: number; to: number };

/** from から to までの間に落ちていた区間。いまも落ちているものは、now までにする */
export const redIn = ({ red, now }: Pick<Rows, 'red' | 'now'>, from: number, to: number): Red[] =>
  red
    .map((one) => ({ from: Math.max(one.from, from), to: Math.min(one.to ?? now, to, now) }))
    .filter((one) => one.from < one.to);

/** どれかが落ちていた分。いくつものリポジトリが同時に落ちていても、二重には数えない */
export function redMinutes(red: readonly Red[]): number {
  let [sum, end] = [0, -Infinity];
  // oxlint-disable-next-line no-restricted-syntax -- 重なりを除くため、ここまでの終わりを持って進む
  for (const { from, to } of red.toSorted((a, b) => a.from - b.from)) {
    sum += Math.max(0, to - Math.max(from, end));
    end = Math.max(end, to);
  }
  return Math.round(sum / 60_000);
}
