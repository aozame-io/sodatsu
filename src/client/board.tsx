/** ボード: 見る人が、見たいパネルだけを並べた画面を、何枚でも作る。 */
import { PencilIcon, PlusIcon } from '@najimu/icons/preact';
import {
  Button,
  Drawer,
  InlineEdit,
  Muted,
  Notice,
  Stack,
  TabPanel,
  Tabs,
  useToast,
} from '@najimu/ui/preact';
import { useState } from 'preact/hooks';

import type { Filter } from '../bi/query.ts';
import {
  addBoard,
  type Board,
  NAME_LIMIT,
  putBoard,
  removeBoard,
  returnBoard,
  takeBoards,
} from '../view/boards.ts';
import { FIRST, firstOf, isReady, readyFor } from '../view/ready.ts';
import { isShared, type Received } from '../view/sharing.ts';
import { type View, viewText } from '../view/view.ts';
import { BoardBody } from './boardBody.tsx';
import { BoardMenu } from './boardMenu.tsx';
import { useApp } from './context.ts';
import { Head } from './head.tsx';
import { NewBoard } from './newBoard.tsx';
import { ReceivedBoard } from './receivedBoard.tsx';
import { ConfigFile, Goals, Limits } from './settings.tsx';
import { ShareBoard } from './shareBoard.tsx';
import { TermPicker } from './termPicker.tsx';
import { useBoards } from './useBoards.ts';

const NO_FILTERS: readonly Filter[] = [];
const go = (id: string): void => {
  location.hash = `board/${id}`;
};

export function BoardView({ hash }: { hash: string }) {
  const { screen, view, saveView } = useApp();
  const toast = useToast();
  const { boards, isKept, change } = useBoards();
  const [editing, setEditing] = useState(false);
  const [isMaking, setIsMaking] = useState(false);
  const [sharing, setSharing] = useState<Board | null>(null);
  // 「状況」の並びは、設定ファイルの view で決める。変えたものも、前からと同じく view に残す
  const first = firstOf(view);
  const ready = readyFor(screen.choices, screen.tables);
  const all: (Board & { about?: string })[] = [
    first,
    ...ready.map((one) => ({
      ...one,
      ...boards.own.find(({ id }) => id === one.id),
      name: one.name,
    })),
    ...boards.own.filter(({ id }) => !isReady(id)),
  ];
  const asked = hash.split('/')[1] ?? boards.last;
  const open = all.find(({ id }) => id === asked) ?? first;
  const isFirst = open.id === FIRST;
  const isMine = !isReady(open.id);
  const isChanged = isFirst
    ? viewText(view) !== viewText(screen.view)
    : boards.own.some(({ id }) => id === open.id);

  /** いま開いているボードを、設定ファイルに書く形で見たもの */
  const { filters: _, ...common } = view;
  const shown: View = {
    ...common,
    panels: open.panels,
    ...(open.filters === undefined ? {} : { filters: open.filters }),
  };

  const save = (next: View): void => {
    if (isFirst) {
      saveView(next);
      return;
    }
    const { panels, filters, ...rest } = next;
    const { panels: kept, filters: keptFilters } = view;
    saveView({
      ...rest,
      panels: kept,
      ...(keptFilters === undefined ? {} : { filters: keptFilters }),
    });
    change((now) =>
      putBoard(now, {
        id: open.id,
        name: open.name,
        panels,
        ...(filters === undefined ? {} : { filters }),
      }),
    );
  };
  const make = (board: Board): void => {
    change((now) => addBoard(now, board));
    setIsMaking(false);
    setEditing(true);
    go(board.id);
  };
  const names = all.map(({ name }) => name);
  const take = ({ boards: given, lost }: Received): void => {
    const next = takeBoards(boards, given, names);
    // 別のタブが先に足していても、いま残っているものの後ろに足す
    change((now) => ({ last: next.last, own: [...now.own, ...next.own.slice(boards.own.length)] }));
    setIsMaking(false);
    setEditing(false);
    go(next.last);
    toast(
      `${given.length === 1 ? 'ボードを足した' : `${given.length} 枚のボードを足した`}${lost === 0 ? '' : `。このレポートに無いパネル ${lost} つは抜いた`}`,
    );
  };
  if (isShared(hash))
    return <ReceivedBoard key={hash} hash={hash} onTake={take} onLeave={() => go(boards.last)} />;
  const remove = (): void => {
    const at = boards.own.findIndex(({ id }) => id === open.id);
    change((now) => removeBoard(now, open.id));
    setEditing(false);
    go(FIRST);
    toast(`「${open.name}」を消した`, {
      action: {
        label: '元に戻す',
        onPress: () => {
          change((now) => returnBoard(now, open, at));
          go(open.id);
        },
      },
    });
  };
  const reset = (): void => {
    const before = view;
    if (isFirst) saveView(screen.view);
    else change((now) => ({ ...removeBoard(now, open.id), last: open.id }));
    toast(`「${open.name}」を最初の形に戻した`, {
      action: {
        label: '元に戻す',
        onPress: () => {
          if (isFirst) saveView(before);
          else change((now) => putBoard(now, open));
        },
      },
    });
  };
  return (
    <Stack gap="xl">
      <Head
        title="ボード"
        lead="知りたいことごとの数字とグラフ。自分でも作れる。作ったボードや変えた形はこのブラウザの中だけに残り、ほかの端末やほかの人には、「…」の「このボードを渡す」で渡すまで出ない。"
      />
      {isKept ? null : (
        <Notice tone="warning">
          この開き方では、ブラウザに保存できない。ページを閉じると、変えた形は消える。
        </Notice>
      )}
      <Stack row gap="m" align="between">
        <Tabs
          id="boards"
          label="ボードを選ぶ"
          items={all.map(({ id, name }) => ({ id, title: name }))}
          selected={open.id}
          onSelect={(id) => {
            setEditing(false);
            change((now) => ({ ...now, last: id }));
            go(id);
          }}
        />
        <div class="off-paper">
          {' '}
          <Button emphasis="quiet" onClick={() => setIsMaking(true)}>
            <PlusIcon /> ボードを作る
          </Button>
        </div>
      </Stack>
      <TabPanel key={open.id} tabs="boards" selected={open.id}>
        <Stack gap="l">
          {open.about === undefined ? null : <Muted>{open.about}</Muted>}
          {editing && isMine ? (
            <InlineEdit
              label="ボードの名前"
              value={open.name}
              onSave={(text) => {
                const name = text.trim().slice(0, NAME_LIMIT);
                if (name !== '') change((now) => putBoard(now, { ...open, name }));
              }}
            />
          ) : null}
          <Stack row gap="m" align="between">
            <TermPicker />
            <div class="off-paper">
              {' '}
              <Stack row gap="s">
                <Button
                  emphasis={editing ? 'strong' : 'normal'}
                  onClick={() => setEditing(!editing)}
                >
                  {editing ? (
                    '編集を終わる'
                  ) : (
                    <>
                      <PencilIcon /> 編集
                    </>
                  )}
                </Button>
                <BoardMenu
                  title={open.name}
                  onShare={() => setSharing(open)}
                  {...(isMine ? { onRemove: remove } : isChanged ? { onReset: reset } : {})}
                />
              </Stack>
            </div>
          </Stack>
          <BoardBody
            name={open.name}
            panels={open.panels}
            editing={editing}
            filters={open.filters ?? NO_FILTERS}
            onChange={(panels) => save({ ...shown, panels: [...panels] })}
            onFilters={(filters) => {
              const { filters: _old, ...rest } = shown;
              save(filters.length === 0 ? rest : { ...rest, filters });
            }}
          />
        </Stack>
      </TabPanel>
      {screen.repo === null ? (
        <Muted>
          「全体」は、全部のリポジトリの PR と CI を合わせて数え直したもの。PR
          の多いリポジトリに寄る。
        </Muted>
      ) : null}

      {isMaking ? (
        <NewBoard
          open={open}
          taken={names}
          onMake={make}
          onTake={take}
          onClose={() => setIsMaking(false)}
        />
      ) : null}
      {sharing === null ? null : (
        <ShareBoard
          board={sharing}
          own={boards.own.filter(({ id }) => !isReady(id))}
          onClose={() => setSharing(null)}
        />
      )}
      <Drawer id="limits" side="bottom" title="境目と目標" closeLabel="閉じる">
        <Stack gap="xl">
          <Muted>どのボードにも同じものが効く。</Muted>
          <Limits />
          <Goals />
        </Stack>
      </Drawer>
      <Drawer id="config" side="bottom" title="設定ファイル" closeLabel="閉じる">
        <ConfigFile view={shown} onSave={save} />
      </Drawer>
    </Stack>
  );
}
