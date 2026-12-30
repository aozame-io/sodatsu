import type { Meta, StoryObj } from '@soroe/soroe';
import { useState } from 'preact/hooks';

import type { Filter } from '../src/bi/query.ts';
import { BoardBody } from '../src/client/boardBody.tsx';
import type { PanelPlace } from '../src/view/view.ts';

type Props = { panels: readonly PanelPlace[]; editing: boolean };
/** 並べ替えや絞り込みを、その場で効かせる */
function Board({ panels: first, editing }: Props) {
  const [panels, setPanels] = useState(first);
  const [filters, setFilters] = useState<readonly Filter[]>([]);
  return (
    <BoardBody
      name="見本"
      panels={panels}
      editing={editing}
      filters={filters}
      onChange={setPanels}
      onFilters={setFilters}
    />
  );
}

/** パネルを並べた 1 枚。編集中は、並べ替え、大きさ、設定、複製ができる。 */
const meta = {
  title: 'ボード/ボード 1 枚',
  component: Board,
  tags: ['!autodocs'],
} satisfies Meta<typeof Board>;
export default meta;
type Story = StoryObj<typeof meta>;

const PANELS: readonly PanelPlace[] = [
  { id: 'wait' },
  { id: 'firstPass' },
  { id: 'wait:chart', width: 2 },
  {
    id: 'data:kinds',
    title: '種類ごとの PR',
    width: 2,
    look: 'rank',
    query: { table: 'pulls', measure: { how: 'count' }, by: 'kind' },
  },
  { id: 'text:note', title: '約束', width: 2, text: '**2 時間**以内に見る。' },
];
export const 見る: Story = { args: { panels: PANELS, editing: false } };
export const 編集中: Story = { args: { panels: PANELS, editing: true } };
export const 編集中スマホ: Story = {
  ...編集中,
  name: '編集中（スマホの幅）',
  globals: { viewport: { value: '360-780', isRotated: false } },
};
export const パネルなし: Story = { args: { panels: [], editing: false } };
