/** 見るだけのボード。設定ファイルの並びと、付いてくる形を選んで見る。作ることも変えることもできない。 */
import { Stack, TabPanel, Tabs } from '@najimu/ui/preact';
import { useState } from 'preact/hooks';

import type { Filter } from '../bi/query.ts';
import { FIRST, type Ready, readyFor } from '../view/ready.ts';
import { BoardBody } from './boardBody.tsx';
import { useApp } from './context.ts';
import { Head } from './head.tsx';
import { TermPicker } from './termPicker.tsx';

const NO_FILTERS: readonly Filter[] = [];
const stay = (): void => undefined;

export function FixedBoard({ hash }: { hash: string }) {
  const { screen, view } = useApp();
  /** 見る人が変えた絞り込み。残さず、開いている間だけ効く */
  const [narrowing, setNarrowing] = useState<Readonly<Record<string, readonly Filter[]>>>({});
  const first: Ready = {
    id: FIRST,
    name: '状況',
    about: 'いま何が変わったかと、いつも見る数字。',
    panels: view.panels,
    ...(view.filters === undefined ? {} : { filters: view.filters }),
  };
  const all = [first, ...readyFor(screen.choices, screen.tables)];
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
        <BoardBody
          name={open.name}
          panels={open.panels}
          filters={narrowing[open.id] ?? open.filters ?? NO_FILTERS}
          editing={false}
          onChange={stay}
          onFilters={(filters) => setNarrowing((now) => ({ ...now, [open.id]: filters }))}
        />
      </TabPanel>
    </Stack>
  );
}
