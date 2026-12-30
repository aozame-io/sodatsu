/** 選んだ期間の数字を、画面の中で数える。長さで選ぶ期間の数字は、書き出すときに入れてある。 */
import { rowsIn } from '../view/merge.ts';
import { numbersOf } from '../view/metrics.ts';
import type { Rows } from '../view/rows.ts';
import type { Screen } from '../view/screen.ts';
import { spentIn, tailIn } from '../view/spent.ts';
import type { Term } from '../view/term.ts';

const counted = <T extends Screen>(screen: T, rows: Rows, term: Term): T => ({
  ...screen,
  numbers: { ...screen.numbers, [term.key]: numbersOf(rows, term) },
  spent: { ...screen.spent, [term.key]: spentIn(rows, term, screen.choices) },
  tail: { ...screen.tail, [term.key]: tailIn(rows, term, screen.choices) },
});

export function countIn(screen: Screen, term: Term): Screen {
  const { rows } = screen;
  if (rows === null || term.key in screen.numbers) return screen;
  return {
    ...counted(screen, rows, term),
    members: screen.members.map((member) => counted(member, rowsIn(rows, member.repo), term)),
  };
}
