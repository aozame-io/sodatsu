/** ボードの上の場所。設定ファイルの幅（1〜4）と、画面で動かしたあとの場所（at）を、マスの数で並べる。 */
import { keyOf, type PanelPlace } from './view.ts';

/** 広い画面での列の数。幅の 1 は、そのうち 3 列 */
export const COLUMNS = 12;
const PER_WIDTH = COLUMNS / 4;
/** 何も決めていないときの高さ。中身が長ければ、見るときに伸びる */
const HEIGHT = 8;
/** 表から数えた数字 1 つは、動きの線が無い分だけ低い */
const NUMBER = 5;

export type Spot = { column: number; row: number; width: number; height: number };
export const sizeOf = ({
  width = 1,
  height = 1,
  look,
}: PanelPlace): Pick<Spot, 'width' | 'height'> => ({
  width: width * PER_WIDTH,
  height: height * (look === 'number' ? NUMBER : HEIGHT),
});

/** 場所の決まっていないパネルを、左から順に、入らなければ次の段に置く。決まっているものがあれば、その下から始める */
export function spotsOf(panels: readonly PanelPlace[]): ReadonlyMap<string, Spot> {
  const known = panels.flatMap(({ at }) => at ?? []);
  const start = Math.max(1, ...known.map(({ row, height }) => row + height));
  const placed = panels.reduce(
    ({ spots, column, row, next }, panel) => {
      const key = keyOf(panel);
      if (panel.at !== undefined) return { spots: spots.set(key, panel.at), column, row, next };
      const size = sizeOf(panel);
      const isFull = column + size.width > COLUMNS + 1;
      const spot = { column: isFull ? 1 : column, row: isFull ? next : row, ...size };
      return {
        spots: spots.set(key, spot),
        column: spot.column + size.width,
        row: spot.row,
        next: Math.max(next, spot.row + size.height),
      };
    },
    { spots: new Map<string, Spot>(), column: 1, row: start, next: start },
  );
  return placed.spots;
}
