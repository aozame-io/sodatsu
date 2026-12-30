/** ボード 1 枚。見るときと、並べ替えたり足したりするときの両方。 */
import { WidgetDashboard } from '@najimu/dashboard/preact';
import { Empty, Stack } from '@najimu/ui/preact';
import { useRef } from 'preact/hooks';

import { narrowed } from '../bi/filter.ts';
import type { Filter } from '../bi/query.ts';
import { PULLS_QUERY, reachOf } from '../view/narrow.ts';
import type { PanelPlace } from '../view/view.ts';
import { BoardFilters } from './boardFilters.tsx';
import { useApp } from './context.ts';
import { Panel } from './panel.tsx';
import { panelsFrom, placesOf } from './places.ts';
import { useCells } from './useCells.ts';
import { widgetsOf } from './widgets.tsx';

type Props = {
  name: string;
  panels: readonly PanelPlace[];
  filters: readonly Filter[];
  editing: boolean;
  onChange: (panels: readonly PanelPlace[]) => void;
  onFilters: (filters: Filter[]) => void;
};

export function BoardBody({ name, panels, filters, editing, onChange, onFilters }: Props) {
  const { screen, links } = useApp();
  const { choices, tables, branch } = screen;
  const box = useRef<HTMLDivElement>(null);
  const cells = useCells(box, editing);
  const widgets = widgetsOf({ choices, tables, branch, repos: links.repos }, panels, (panel) => (
    <Panel
      panel={panel}
      filters={filters}
      onNarrow={(more) => onFilters(narrowed(filters, more))}
    />
  ));
  return (
    <Stack gap="l">
      <BoardFilters
        queries={[
          ...panels.flatMap(({ query }) => query ?? []),
          ...(panels.some(({ id }) => reachOf(id) === 'pull') ? [PULLS_QUERY] : []),
        ]}
        filters={filters}
        onChange={onFilters}
      />
      <div ref={box} class="board">
        <WidgetDashboard
          label={name}
          widgets={widgets}
          items={placesOf(panels)}
          cells={cells}
          editing={editing}
          enlargeable
          remember="sodatsu:board"
          onChange={(places) => onChange(panelsFrom(places, panels, widgets, choices))}
          empty={
            <Empty title="まだパネルが無い">
              「編集」を押すと、見たい数字やグラフを、一覧から足せる
            </Empty>
          }
        />
      </div>
    </Stack>
  );
}
