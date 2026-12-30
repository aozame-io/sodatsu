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
    const whole = box.current;
    if (whole === null) return undefined;
    const measure = (): void => {
      if (whole.clientWidth > 0) setWidth(whole.clientWidth);
    };
    measure();
    const sizes = new ResizeObserver(measure);
    sizes.observe(whole);
    return () => sizes.disconnect();
  }, [box]);
  const columns = editing || width >= WIDE ? COLUMNS : COLUMNS / 2;
  return { width: Math.floor((width + GAP) / columns), height: 32 };
}
