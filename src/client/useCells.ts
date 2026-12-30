/** ボードのマスの大きさ。広い画面では、いつも 12 列にする。狭いと 6 列で、入る分だけ横に並べ直す。 */
import type { WidgetCells } from '@najimu/dashboard/preact';
import type { RefObject } from 'preact';
import { useLayoutEffect, useState } from 'preact/hooks';

import { COLUMNS } from '../view/placing.ts';

const GAP = 16;
/** これより狭いと、4 分の 1 のパネルに「4時間17分」が収まらない */
const WIDE = 880;

export function useCells(box: RefObject<HTMLElement | null>, editing: boolean): WidgetCells {
  const [width, setWidth] = useState(1000);
  useLayoutEffect(() => {
    // 編集中は一覧が横に開くので、外側ではなく、置く所の幅を見る
    const grid = box.current?.querySelector<HTMLElement>('[data-widget-grid]');
    if (grid === null || grid === undefined) return undefined;
    const measure = (): void => {
      if (grid.clientWidth > 0) setWidth(grid.clientWidth);
    };
    measure();
    const sizes = new ResizeObserver(measure);
    sizes.observe(grid);
    return () => sizes.disconnect();
  }, [box, editing]);
  const columns = editing || width >= WIDE ? COLUMNS : COLUMNS / 2;
  return { width: Math.floor((width + GAP) / columns), height: 32 };
}
