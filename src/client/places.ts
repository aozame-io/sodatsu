/** ボードのパネルと、Najimu の WidgetDashboard に置くものの行き来。 */
import type { DashboardWidget, WidgetPlace } from '@najimu/dashboard/preact';

import { lookOf } from '../bi/look.ts';
import { rec } from '../json.ts';
import { isMetric, metricFor } from '../view/panelIds.ts';
import { spotsOf } from '../view/placing.ts';
import { type Choices, keyOf, type PanelPlace, readPanel, TITLE_LIMIT } from '../view/view.ts';

/** 一覧の「文章」の名前 */
export const TEXT = 'text:new';
/** 一覧のどれから置いたか。表から作ったものは、名前ではなく表で決める */
export const widgetOf = ({ id, query, text }: PanelPlace): string =>
  query === undefined ? (text === undefined ? id : TEXT) : `data:${query.table}`;

/** 場所と題名のほか、パネルに決めてあるもの */
export function dataOf(
  panel: PanelPlace,
): Omit<PanelPlace, 'width' | 'height' | 'at' | 'title' | 'key'> {
  const { width: _w, height: _h, at: _at, title: _title, key: _key, ...data } = panel;
  return data;
}
/** 場所と題名は WidgetDashboard が持ち、残りは data に入れる */
export function placesOf(panels: readonly PanelPlace[]): WidgetPlace[] {
  const spots = spotsOf(panels);
  return panels.map((panel) => {
    const { title } = panel;
    return {
      id: keyOf(panel),
      widget: widgetOf(panel),
      ...spots.get(keyOf(panel)),
      ...(title === undefined ? {} : { title }),
      data: dataOf(panel),
    };
  });
}

/** 置いたものをパネルに戻す。読めない data は、残してあったものと同じ確かめ方で落とす */
export function panelFrom(
  { id: key, title }: { id: string; title?: string | undefined },
  data: unknown,
  choices: Choices,
): PanelPlace | null {
  const given = rec(data);
  try {
    return readPanel(
      {
        ...given,
        ...(title === undefined ? {} : { title: title.slice(0, TITLE_LIMIT) }),
        ...(given['id'] === key ? {} : { key }),
      },
      choices,
    );
  } catch {
    return null;
  }
}

/** 数字 1 つの幅では、グラフも比べる棒も狭い */
const isWide = ({ id, look = 'bar', query }: PanelPlace): boolean =>
  query === undefined ? metricFor(id) !== null && !isMetric(id) : lookOf(look).drops !== 'both';
const HALF = 6;

export function panelsFrom(
  places: readonly WidgetPlace[],
  before: readonly PanelPlace[],
  widgets: Readonly<Record<string, Pick<DashboardWidget, 'title' | 'data'>>>,
  choices: Choices,
): PanelPlace[] {
  return places.flatMap((place) => {
    const { id, column = 1, row = 1, width = 3, height = 8 } = place;
    const widget = widgets[place.widget];
    const data = place.data ?? widget?.data;
    // 表から作るものには題名が要る。消したら、元の題名に戻す
    const title = place.title ?? (rec(data)['query'] === undefined ? undefined : widget?.title);
    const was = before.find((one) => keyOf(one) === id);
    // 読めない形になっても、置いてあったものは消さない
    const panel = panelFrom({ id, title }, data, choices) ?? was;
    if (panel === undefined) return [];
    const isWidened = was !== undefined && !isWide(was) && isWide(panel) && width < HALF;
    const { width: _w, height: _h, ...rest } = panel;
    return [{ ...rest, at: { column, row, width: isWidened ? HALF : width, height } }];
  });
}
