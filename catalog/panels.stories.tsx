import type { Meta, StoryObj } from '@soroe/soroe';

import { Panel } from '../src/client/panel.tsx';

/** ボードに置く、パネル 1 つの中身。題名と枠は、ボードが付ける。 */
const meta = {
  title: 'ボード/パネル',
  component: Panel,
  args: { filters: [] },
} satisfies Meta<typeof Panel>;
export default meta;
type Story = StoryObj<typeof meta>;

const many = { sample: 'many' };
const empty = { sample: 'empty' };
const kinds = {
  id: 'data:kinds',
  title: '種類ごとの PR',
  look: 'rank',
  query: { table: 'pulls', measure: { how: 'count' }, by: 'kind' },
} as const;

export const 数字: Story = { args: { panel: { id: 'wait' } } };
export const 数字なし: Story = { ...数字, name: '数字（PR がまだ無い）', parameters: empty };
export const 動き: Story = { args: { panel: { id: 'wait:chart' } } };
export const リポジトリで比べる: Story = {
  args: { panel: { id: 'wait:repos' } },
  parameters: many,
};
export const 変わった所: Story = { args: { panel: { id: 'changes' } } };
export const 種類ごとの割合: Story = { args: { panel: { id: 'viewpoints' } } };
export const 表から作る: Story = { args: { panel: kinds } };
export const 表から作るデータなし: Story = {
  ...表から作る,
  name: '表から作る（データなし）',
  parameters: empty,
};
/** 表に無い列での絞り込みは、効いていないと言う */
export const 効かない絞り込み: Story = {
  args: { panel: kinds, filters: [{ column: 'what', is: 'eq', value: 'マージした' }] },
};
export const 無い表: Story = {
  args: { panel: { ...kinds, query: { ...kinds.query, table: 'gone' } } },
};
export const 文章: Story = {
  args: {
    panel: {
      id: 'text:note',
      text: '# 見方\n\n**待ち**が 2 時間を越えたら、`stalls` の節を見る。\n\n- 1 つ目\n- 2 つ目\n\n> 決めた日: 1/10\n\n```\nbun run --bun sodatsu\n```',
    },
  },
};
export const 文章なし: Story = { args: { panel: { id: 'text:note', text: '' } } };
