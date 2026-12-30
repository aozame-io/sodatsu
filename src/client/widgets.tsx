/** ボードに置けるもの全部を、Najimu の WidgetDashboard に渡す形で並べる。 */
import type { DashboardWidget } from '@najimu/dashboard/preact';
import { TableIcon, TextLtrIcon } from '@najimu/icons/preact';
import { Muted } from '@najimu/ui/preact';
import type { VNode } from 'preact';

import type { Measure } from '../bi/query.ts';
import { type Column, isOwnTable, type Table } from '../bi/table.ts';
import { changePanel } from '../view/boards.ts';
import { isMetric, pluginOf } from '../view/panelIds.ts';
import { sizeOf } from '../view/placing.ts';
import { type Choices, keyOf, type PanelPlace, panelsOf } from '../view/view.ts';
import { PanelBox } from './panelBox.tsx';
import { aboutOf, nameFor, placeOf, titleOf } from './panelNames.tsx';
import { PanelSettings } from './panelSettings.tsx';
import { dataOf, panelFrom, TEXT, widgetOf } from './places.ts';

type Shown = {
  choices: Choices;
  tables: readonly Table[];
  branch: string;
  repos: readonly { name: string }[];
};
/** 一覧に出すもの全部。placed は、いまのレポートに無い表から作った分も、ボードでは消さずに出すため */
/** 自分で置いた表に、数の列が 1 つだけあれば、見たいのは行の数ではなくその合計 */
function startOf(id: string, columns: readonly Column[]): Measure {
  const [only, ...others] = columns.filter(({ type }) => type === 'number');
  return isOwnTable(id) && only !== undefined && others.length === 0
    ? { how: 'sum', column: only.id }
    : { how: 'count' };
}

export function widgetsOf(
  { choices, tables, branch, repos }: Shown,
  placed: readonly PanelPlace[],
  draw: (panel: PanelPlace) => VNode,
): Record<string, DashboardWidget> {
  const made = (panel: PanelPlace, about: Partial<DashboardWidget> & { icon: VNode }) => {
    const data = dataOf(panel);
    const { icon, ...more } = about;
    const widget: DashboardWidget = {
      title: nameFor(panel, branch),
      ...sizeOf(panel),
      minSize: { width: 2, height: 3 },
      grows: true,
      picture: icon,
      data,
      ...more,
      draw: ({ id, data: kept, title }) => {
        const own = panelFrom({ id: id ?? panel.id, title }, kept, choices);
        if (own === null) return <Muted>このパネルは読めない</Muted>;
        return (
          <PanelBox panel={own} repos={repos}>
            {draw(own)}
          </PanelBox>
        );
      },
      editor: ({ id, settings, data: kept, onChange }) => {
        const own = panelFrom({ id, title: nameFor(panel, branch) }, kept, choices);
        if (own === null) return null;
        return (
          <PanelSettings
            panel={own}
            onChange={(change) => {
              const [next] = changePanel([own], keyOf(own), change);
              if (next === undefined) return;
              onChange(settings, dataOf(next));
            }}
          />
        );
      },
    };
    return widget;
  };
  const sections: [string, DashboardWidget][] = panelsOf({ ...choices, plugins: choices.shown })
    .map((id) => ({ id, about: aboutOf(id) }))
    .toSorted((x, y) => placeOf(x.about.group) - placeOf(y.about.group))
    .map(({ id, about: { group, icon, description } }): [string, DashboardWidget] => [
      id,
      made(
        {
          id,
          ...(isMetric(id) ? {} : { width: pluginOf(id) === null ? 2 : 4 }),
        },
        { group, icon, description, title: titleOf(id, branch) },
      ),
    ]);
  const text: PanelPlace = { id: TEXT, title: '文章', width: 2, text: '押して、ここに書く。' };
  const own = tables.map(({ id, title, about, time, columns }): [string, DashboardWidget] => {
    const measure = startOf(id, columns);
    return [
      `data:${id}`,
      made(
        {
          id: `data:${id}`,
          title: measure.how === 'count' ? `${title}の数` : title,
          width: 2,
          look: time === undefined ? 'number' : 'bar',
          query: {
            table: id,
            measure,
            ...(time === undefined ? {} : { by: time }),
          },
        },
        { group: '表から作る', icon: <TableIcon />, description: about },
      ),
    ];
  });
  const known: Record<string, DashboardWidget> = Object.fromEntries([
    ...sections,
    [
      TEXT,
      made(text, {
        group: '自分で書く',
        icon: <TextLtrIcon />,
        description: '見方や約束を書いておく',
      }),
    ],
    ...own,
  ]);
  const others = placed.filter((panel) => !Object.hasOwn(known, widgetOf(panel)));
  return {
    ...known,
    ...Object.fromEntries(
      others.map((panel) => [
        widgetOf(panel),
        made(panel, { group: 'いまのレポートに無い', icon: <TableIcon /> }),
      ]),
    ),
  };
}
