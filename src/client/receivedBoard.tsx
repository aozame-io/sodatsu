/** リンクで渡されたボード。足すと決めるまでは、見せるだけで残さない。 */
import { PlusIcon } from '@najimu/icons/preact';
import { Button, Loading, Notice, Stack } from '@najimu/ui/preact';
import { useEffect, useState } from 'preact/hooks';

import type { Filter } from '../bi/query.ts';
import { messageOf } from '../errors.ts';
import { readHash, type Received } from '../view/sharing.ts';
import { BoardBody } from './boardBody.tsx';
import { useApp } from './context.ts';
import { Head } from './head.tsx';
import { TermPicker } from './termPicker.tsx';

const stay = (): void => undefined;

type Props = {
  hash: string;
  onTake: (received: Received) => void;
  onLeave: () => void;
};
export function ReceivedBoard({ hash, onTake, onLeave }: Props) {
  const { choices } = useApp().screen;
  const [got, setGot] = useState<Received | string | null>(null);
  /** 見ている間に変えた絞り込み。足すときは、渡されたままの形で足す */
  const [narrowing, setNarrowing] = useState<readonly Filter[] | null>(null);
  useEffect(() => {
    let isOpen = true;
    const read = async (): Promise<void> => {
      const next = await readHash(hash, choices).catch(messageOf);
      if (isOpen) setGot(next);
    };
    void read();
    return () => {
      isOpen = false;
    };
  }, [hash, choices]);
  if (got === null) return <Loading>ボードを読んでいる</Loading>;
  const leave = <Button onClick={onLeave}>自分のボードへ</Button>;
  const [board] = typeof got === 'string' ? [] : got.boards;
  if (typeof got === 'string' || board === undefined)
    return (
      <Stack gap="xl">
        <Head title="ボード" lead="渡されたボードを開けなかった。" />
        <Notice tone="danger">{typeof got === 'string' ? got : 'ボードが入っていない'}</Notice>
        <Stack row>{leave}</Stack>
      </Stack>
    );
  return (
    <Stack gap="xl">
      <Head title={board.name} lead="リンクで渡されたボード。足すまでは、このブラウザに残らない。">
        <TermPicker />
      </Head>
      {got.lost === 0 ? null : (
        <Notice tone="warning">
          このレポートに無いか、読めないパネル {got.lost} つを抜いている。
        </Notice>
      )}
      <Stack row gap="s">
        <Button emphasis="strong" onClick={() => onTake(got)}>
          <PlusIcon /> 自分のボードに足す
        </Button>
        {leave}
      </Stack>
      <BoardBody
        name={board.name}
        panels={board.panels}
        filters={narrowing ?? board.filters ?? []}
        editing={false}
        onChange={stay}
        onFilters={setNarrowing}
      />
    </Stack>
  );
}
