/** 選んだ期間の数字を、画面の中で数える。長さで選ぶ期間の数字は、書き出すときに入れてある。 */
import { rowsIn } from '../view/merge.ts';
import { numbersOf } from '../view/metrics.ts';
import type { Screen } from '../view/screen.ts';
import type { Term } from '../view/term.ts';

export function countIn(screen: Screen, term: Term): Screen {
  const { rows } = screen;
  if (rows === null || term.key in screen.numbers) return screen;
  return {
    ...screen,
    numbers: { ...screen.numbers, [term.key]: numbersOf(rows, term) },
    members: screen.members.map((member) => ({
      ...member,
      numbers: { ...member.numbers, [term.key]: numbersOf(rowsIn(rows, member.repo), term) },
    })),
  };
}
