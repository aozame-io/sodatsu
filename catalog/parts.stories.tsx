import { Stack } from '@najimu/ui/preact';
import type { Meta, StoryObj } from '@soroe/soroe';

import { useApp, useRows } from '../src/client/context.ts';
import { Head } from '../src/client/head.tsx';
import { Moved } from '../src/client/moved.tsx';
import { HalfBars, PullList, ToneBadge } from '../src/client/parts.tsx';
import { Scatter } from '../src/client/scatter.tsx';
import { SheetTable } from '../src/client/sheetTable.tsx';
import { TermPicker } from '../src/client/termPicker.tsx';
import { compare } from '../src/view/compare.ts';
import { metricOf, show } from '../src/view/metrics.ts';
import { LONG } from './sample.ts';

/** いくつもの画面で使う、小さい部品。 */
const meta = {
  title: '共通/小さい部品',
  // PR を押すと、横から出る中身が開く。1 ページに 1 つなので、並べたページは作らない
  tags: ['!autodocs'],
} satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

const PHONE = { viewport: { value: '360-780', isRotated: false } };
const empty = { sample: 'empty' };

export const 見出し: Story = {
  render: () => (
    <Head title="マージまでが遅くなった" lead="直近7日と、その前の7日で比べた。">
      <TermPicker />
    </Head>
  ),
};
export const 見出し長い: Story = {
  name: '見出し（長い名前、スマホの幅）',
  globals: PHONE,
  render: () => <Head title={LONG} lead={LONG} />,
};
export const 印: Story = {
  render: () => (
    <Stack row gap="s">
      <ToneBadge tone="bad" />
      <ToneBadge tone="good" />
      <ToneBadge tone="neutral" />
      <ToneBadge tone="thin" />
    </Stack>
  ),
};
export const 直近とその前の棒: Story = { render: () => <HalfBars metric={metricOf('wait')} /> };
export const 直近とその前の棒なし: Story = {
  ...直近とその前の棒,
  name: '直近とその前の棒（データなし）',
  parameters: empty,
};

function Change() {
  const { screen, term, view } = useApp();
  return (
    <Moved item={compare(screen, metricOf('wait'), term, view.limits)}>
      <ToneBadge tone="bad" />
    </Moved>
  );
}
export const その前からの動き: Story = { render: () => <Change /> };

function Pulls() {
  const { pulls } = useRows();
  return (
    <PullList items={pulls.slice(-8).map((pull) => ({ pull, note: `${show(pull.lines)}行` }))} />
  );
}
/** 押すと、PR の一生が出る */
export const PRの一覧: Story = { name: 'PR の一覧', render: () => <Pulls /> };
export const PRの一覧スマホ: Story = {
  ...PRの一覧,
  name: 'PR の一覧（スマホの幅）',
  globals: PHONE,
};

function Dots() {
  const { pulls } = useRows();
  return <Scatter pulls={pulls} chosen={new Set(pulls.filter(({ lines }) => lines > 200))} />;
}
export const PRの散布図: Story = { name: 'PR の散布図', render: () => <Dots /> };

function Sheet() {
  const { pulls } = useRows();
  return (
    <SheetTable
      label="PR"
      columns={[
        { id: 'title', title: '題名', sortable: true, cell: ({ title }) => title },
        {
          id: 'lines',
          title: '行数',
          end: true,
          sortable: true,
          value: ({ lines }) => lines,
          cell: ({ lines }) => show(lines),
        },
      ]}
      rows={pulls.map(({ id, title, lines }) => ({ id: String(id), title, lines }))}
    />
  );
}
export const 行の多い表: Story = { render: () => <Sheet /> };
export const 行の多い表なし: Story = {
  ...行の多い表,
  name: '行の多い表（データなし）',
  parameters: empty,
};
