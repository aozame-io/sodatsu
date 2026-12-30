/** ボード: 見る人が、見たいパネルだけを並べた画面を、何枚でも作る。 */
import {
  EllipsisIcon,
  PencilIcon,
  PlusIcon,
  ResetIcon,
  SettingsIcon,
  SlidersIcon,
  TrashIcon,
} from '@najimu/icons/preact';
import {
  Button,
  Drawer,
  InlineEdit,
  Menu,
  MenuItem,
  MenuSeparator,
  Muted,
  Notice,
  Stack,
  TabPanel,
  Tabs,
  useToast,
} from '@najimu/ui/preact';
import { useState } from 'preact/hooks';

import {
  addBoard,
  type Board,
  changeBoard,
  FIRST,
  NAME_LIMIT,
  removeBoard,
  returnBoard,
} from '../view/boards.ts';
import { type View, viewText } from '../view/view.ts';
import { BoardBody } from './boardBody.tsx';
import { useApp } from './context.ts';
import { Head } from './head.tsx';
import { NewBoard } from './newBoard.tsx';
import { ConfigFile, Goals, Limits } from './settings.tsx';
import { TermPicker } from './termPicker.tsx';
import { useBoards } from './useBoards.ts';

const go = (id: string): void => {
  location.hash = `board/${id}`;
};

export function BoardView({ hash }: { hash: string }) {
  const { screen, view, saveView } = useApp();
  const toast = useToast();
  const { boards, isKept, change } = useBoards();
  const [editing, setEditing] = useState(false);
  const [isMaking, setIsMaking] = useState(false);
  // 付いてくるボードの並びは、前からと同じく view に残す
  const first: Board = { id: FIRST, name: '標準', panels: view.panels };
  const all = [first, ...boards.own];
  const asked = hash.split('/')[1] ?? boards.last;
  const open = all.find(({ id }) => id === asked) ?? first;
  const isFirst = open.id === FIRST;

  const save = (next: View): void => {
    if (isFirst) {
      saveView(next);
      return;
    }
    const { panels, ...rest } = next;
    saveView({ ...rest, panels: view.panels });
    change((now) => changeBoard(now, open.id, { panels }));
  };
  const make = (board: Board): void => {
    change((now) => addBoard(now, board));
    setIsMaking(false);
    setEditing(true);
    go(board.id);
  };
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
    saveView(screen.view);
    toast('最初の形に戻した', { action: { label: '元に戻す', onPress: () => saveView(before) } });
  };
  return (
    <Stack gap="xl">
      <Head
        title="ボード"
        lead="見たい数字だけを、自分で並べる。作ったボードはこのブラウザの中だけに残り、ほかの端末やほかの人には出ない。"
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
        <Button emphasis="quiet" onClick={() => setIsMaking(true)}>
          <PlusIcon /> ボードを作る
        </Button>
      </Stack>
      <TabPanel key={open.id} tabs="boards" selected={open.id}>
        <Stack gap="l">
          {editing && !isFirst ? (
            <InlineEdit
              label="ボードの名前"
              value={open.name}
              onSave={(text) => {
                const name = text.trim().slice(0, NAME_LIMIT);
                if (name !== '') change((now) => changeBoard(now, open.id, { name }));
              }}
            />
          ) : null}
          <Stack row gap="m" align="between">
            <TermPicker />
            <Stack row gap="s">
              <Button emphasis={editing ? 'strong' : 'normal'} onClick={() => setEditing(!editing)}>
                {editing ? (
                  '編集を終わる'
                ) : (
                  <>
                    <PencilIcon /> 編集
                  </>
                )}
              </Button>
              <Menu label="ほかの操作" icon={<EllipsisIcon />}>
                <MenuItem title="境目と目標" icon={<SlidersIcon />} opens="limits" />
                <MenuItem title="設定ファイル" icon={<SettingsIcon />} opens="config" />
                {isFirst && viewText(view) === viewText(screen.view) ? null : (
                  <>
                    <MenuSeparator />
                    {isFirst ? (
                      <MenuItem title="最初の形に戻す" icon={<ResetIcon />} onClick={reset} />
                    ) : (
                      <MenuItem
                        title="このボードを消す"
                        tone="danger"
                        icon={<TrashIcon />}
                        onClick={remove}
                      />
                    )}
                  </>
                )}
              </Menu>
            </Stack>
          </Stack>
          <BoardBody
            name={open.name}
            panels={open.panels}
            editing={editing}
            onChange={(panels) => save({ ...view, panels: [...panels] })}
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
          taken={all.map(({ name }) => name)}
          onMake={make}
          onClose={() => setIsMaking(false)}
        />
      ) : null}
      <Drawer id="limits" side="bottom" title="境目と目標" closeLabel="閉じる">
        <Stack gap="xl">
          <Muted>どのボードにも同じものが効く。</Muted>
          <Limits />
          <Goals />
        </Stack>
      </Drawer>
      <Drawer id="config" side="bottom" title="設定ファイル" closeLabel="閉じる">
        <ConfigFile view={{ ...view, panels: open.panels }} onSave={save} />
      </Drawer>
    </Stack>
  );
}
