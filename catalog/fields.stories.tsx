import { Button, Stack } from '@najimu/ui/preact';
import type { Meta, StoryObj } from '@soroe/soroe';
import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';

import type { Filter, Query } from '../src/bi/query.ts';
import type { Level } from '../src/bi/style.ts';
import { BoardFilters } from '../src/client/boardFilters.tsx';
import { Choose } from '../src/client/choose.tsx';
import { useApp } from '../src/client/context.ts';
import { Levels } from '../src/client/levelFields.tsx';
import { NewBoard } from '../src/client/newBoard.tsx';
import { PanelSettings } from '../src/client/panelSettings.tsx';
import { QueryEditor } from '../src/client/queryEditor.tsx';
import { ConfigFile, Goals, Limits } from '../src/client/settings.tsx';
import { TermPicker } from '../src/client/termPicker.tsx';
import { changePanel } from '../src/view/boards.ts';
import { keyOf, type PanelPlace } from '../src/view/view.ts';
import { LONG } from './sample.ts';

/** 値を持つ欄。変えると、その場で変わる */
function Kept<T>({
  first,
  children,
}: {
  first: T;
  children: (value: T, set: (next: T) => void) => ComponentChildren;
}) {
  const [value, setValue] = useState(first);
  return <>{children(value, setValue)}</>;
}

/** 期間、絞り込み、パネルやボードの設定。 */
const meta = { title: 'ボード/設定の欄' } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

const query: Query = {
  table: 'pulls',
  measure: { how: 'count' },
  by: 'kind',
  filters: [{ column: 'lines', is: 'over', value: 100 }],
};
const panel: PanelPlace = {
  id: 'data:kinds',
  title: '種類ごとの PR',
  look: 'rank',
  width: 2,
  query,
};
const nothing = (): void => undefined;

export const 期間: Story = { render: () => <TermPicker /> };

function Narrowing() {
  return (
    <Kept<readonly Filter[]> first={[]}>
      {(filters, set) => <BoardFilters queries={[query]} filters={filters} onChange={set} />}
    </Kept>
  );
}
export const ボードの絞り込み: Story = { render: () => <Narrowing /> };

function Asking() {
  const { tables, tz } = useApp().screen;
  return (
    <Kept first={query}>
      {(now, set) => <QueryEditor tables={tables} query={now} tz={tz} onChange={set} />}
    </Kept>
  );
}
export const 問い合わせ: Story = { render: () => <Asking /> };

const LEVELS: readonly Level[] = [
  { from: 0, label: '少ない', tone: 'success' },
  { from: 50, label: '多い', tone: 'danger' },
];
export const しきい値: Story = {
  render: () => (
    <Kept<readonly Level[]> first={LEVELS}>
      {(levels, set) => <Levels levels={levels} onChange={(next) => set(next ?? [])} />}
    </Kept>
  ),
};

export const 境目: Story = { render: () => <Limits /> };
export const 目標: Story = { render: () => <Goals /> };

function File() {
  const { view, saveView } = useApp();
  return <ConfigFile view={view} onSave={saveView} />;
}
export const 設定ファイル: Story = { render: () => <File /> };

export const 選ぶ欄: Story = {
  render: () => (
    <Stack gap="l">
      <Choose
        label="表"
        hint="どの表から数えるか"
        value="a"
        items={[
          { id: 'a', title: 'プルリクエスト' },
          { id: 'b', title: LONG },
        ]}
        onPick={nothing}
      />
      <Choose label="選ばない" value="" none="分けない" items={[]} onPick={nothing} />
      <Choose<string> label="無くなった列" value="gone" items={[]} onPick={nothing} />
    </Stack>
  ),
};

/** 開いて見る */
function Opening({
  name,
  children,
}: {
  name: string;
  children: (close: () => void) => ComponentChildren;
}) {
  const [isOpen, setIsOpen] = useState(true);
  return (
    <>
      <Button onClick={() => setIsOpen(true)}>{name}</Button>
      {isOpen ? children(() => setIsOpen(false)) : null}
    </>
  );
}
// 画面の前に出るので、並べたページには入れない（tags は、動かさずに読まれるので、じかに書く）
export const パネルの設定: Story = {
  tags: ['!autodocs'],
  render: () => (
    <Opening name="設定を開く">
      {(close) => (
        <Kept<PanelPlace[]> first={[panel]}>
          {(now, set) => (
            <PanelSettings
              panel={now[0] ?? panel}
              onChange={(change) => set(changePanel(now, keyOf(panel), change))}
              onRemove={close}
              onClose={close}
            />
          )}
        </Kept>
      )}
    </Opening>
  ),
};
export const ボードを作る: Story = {
  tags: ['!autodocs'],
  render: () => (
    <Opening name="ボードを作る">
      {(close) => (
        <NewBoard
          open={{ name: '状況', panels: [panel] }}
          taken={['新しいボード']}
          onMake={close}
          onClose={close}
        />
      )}
    </Opening>
  ),
};
