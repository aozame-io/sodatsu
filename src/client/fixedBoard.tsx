/** 見るだけのボード。設定ファイルの並びと、付いてくる形を選んで見る。作ることも変えることもできない。 */
import { Stack, TabPanel, Tabs } from '@najimu/ui/preact';

import { FIRST, readyFor } from '../view/boards.ts';
import { BoardBody } from './boardBody.tsx';
import { useApp } from './context.ts';
import { Head } from './head.tsx';
import { TermPicker } from './termPicker.tsx';

const stay = (): void => undefined;

export function FixedBoard({ hash }: { hash: string }) {
  const { screen, view } = useApp();
  const first = {
    id: FIRST,
    name: '状況',
    about: 'いま何が変わったかと、いつも見る数字。',
    panels: view.panels,
  };
  const all = [first, ...readyFor(screen.choices)];
  const open = all.find(({ id }) => id === hash.split('/')[1]) ?? first;
  return (
    <Stack gap="xl">
      <Head title="ボード" lead={open.about}>
        <TermPicker />
      </Head>
      <Tabs
        id="boards"
        label="ボードを選ぶ"
        items={all.map(({ id, name }) => ({ id, title: name }))}
        selected={open.id}
        onSelect={(id) => {
          location.hash = `board/${id}`;
        }}
      />
      <TabPanel key={open.id} tabs="boards" selected={open.id}>
        <BoardBody name={open.name} panels={open.panels} editing={false} onChange={stay} />
      </TabPanel>
    </Stack>
  );
}
