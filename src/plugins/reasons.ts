/** 「開発の速さと、力の配り方」の、何を見て分けたかの表 */
import { percent } from '../math.ts';
import type { Panel } from '../plugin.ts';
import { CLUES, type Doubt, type Verdict } from './purpose.ts';

const SHOWN = 20;
/** by と detail は、見分けた手がかり。分け方を設定で決めていれば無い */
export type Judged = { at: number; number: number; purpose: string } & Partial<
  Pick<Verdict, 'by' | 'detail'>
>;
/** 何を見て分けたか。間違いに気付いて、設定で直せるように */
export function reasons(rows: readonly Judged[], doubts: readonly Doubt[]): Panel[] {
  const newest = rows.toSorted((a, b) => b.at - a.at).slice(0, SHOWN);
  return [
    {
      type: 'table',
      folded: true,
      title: '何を見て分けたか（全期間）',
      head: ['手がかり', 'PR', '割合（%）'],
      rows: CLUES.flatMap((clue) => {
        const { length } = rows.filter(({ by }) => by === clue);
        return length === 0 ? [] : [[clue, length, percent(length, rows.length)]];
      }),
    },
    {
      type: 'table',
      folded: true,
      title: `新しい ${newest.length} 本の見分け`,
      head: ['PR', '何のため', '手がかり'],
      rows: newest.map(({ number, purpose, by = '', detail = '' }) => [
        `#${number}`,
        purpose,
        detail === '' ? by : `${by}（${detail}）`,
      ]),
    },
    ...(doubts.length === 0
      ? []
      : [
          {
            type: 'table' as const,
            title: 'このリポジトリでは当てにしなかった手がかり',
            head: ['手がかり', 'それだけで見ると', '合っていた（%）', '比べた PR'],
            rows: doubts.map((doubt) => [
              doubt.by,
              doubt.purpose,
              percent(doubt.right, doubt.count),
              doubt.count,
            ]),
          },
        ]),
  ];
}
