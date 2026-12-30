/** ボード 1 枚。見るときと、並べ替えたり足したりするときの両方。 */
import { Dashboard } from '@najimu/dashboard/preact';
import { PlusIcon, RedoIcon, UndoIcon } from '@najimu/icons/preact';
import {
  Button,
  CommandPalette,
  Empty,
  IconButton,
  Notice,
  Stack,
  useToast,
} from '@najimu/ui/preact';
import { useEffect, useRef, useState } from 'preact/hooks';

import { returnPanel } from '../view/boards.ts';
import { type PanelId, type PanelPlace, panelsOf } from '../view/view.ts';
import { useApp } from './context.ts';
import { Panel } from './panel.tsx';
import { aboutOf, isMetric, placeOf, pluginOf, titleOf } from './panelNames.tsx';
import { useSteps } from './useSteps.ts';

type Props = {
  name: string;
  panels: readonly PanelPlace[];
  editing: boolean;
  onChange: (panels: readonly PanelPlace[]) => void;
};
const placeFor = (id: PanelId): PanelPlace => ({
  id,
  ...(isMetric(id) ? {} : { width: pluginOf(id) === null ? 2 : 4 }),
});

export function BoardBody({ name, panels, editing, onChange }: Props) {
  const { screen } = useApp();
  const toast = useToast();
  const [isAdding, setIsAdding] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const [added, setAdded] = useState<PanelId | null>(null);
  const { step, undo, redo } = useSteps(panels, onChange);
  // 「元に戻す」を押すころには、ほかの変更が重なっていることがある
  const nowRef = useRef({ panels, step });
  useEffect(() => {
    nowRef.current = { panels, step };
  });

  // 足したパネルは最後に付くので、画面の外にあることがある
  useEffect(() => {
    if (added === null) return;
    box.current
      ?.querySelector(`[data-widget="${CSS.escape(added)}"]`)
      ?.scrollIntoView({ block: 'start' });
    setAdded(null);
  }, [added]);

  useEffect(() => {
    if (!editing) return undefined;
    const press = (event: KeyboardEvent): void => {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'z') return;
      // 文字を打っている間と、ほかの画面が前に出ている間は、そちらに任せる
      if (event.target instanceof Element && event.target.closest('input, textarea, dialog'))
        return;
      event.preventDefault();
      (event.shiftKey ? redo : undo)?.();
    };
    addEventListener('keydown', press);
    return () => removeEventListener('keydown', press);
  }, [editing, undo, redo]);

  const save = (list: readonly PanelPlace[]): void => {
    step(
      list.map(({ id, width, height }) => ({
        id,
        ...(width === undefined ? {} : { width }),
        ...(height === undefined ? {} : { height }),
      })),
    );
    const at = panels.findIndex((panel) => !list.some(({ id }) => id === panel.id));
    const gone = panels[at];
    if (gone === undefined) return;
    toast(`「${titleOf(gone.id, screen.branch)}」を外した`, {
      action: {
        label: '元に戻す',
        onPress: () => nowRef.current.step(returnPanel(nowRef.current.panels, gone, at)),
      },
    });
  };
  const missing = panelsOf({ ...screen.choices, plugins: screen.choices.shown })
    .filter((id) => !panels.some((panel) => panel.id === id))
    .map((id) => ({ id, title: titleOf(id, screen.branch), ...aboutOf(id) }))
    .toSorted((x, y) => placeOf(x.group) - placeOf(y.group));
  const add = (
    <Button onClick={() => setIsAdding(true)}>
      <PlusIcon /> パネルを足す
    </Button>
  );
  return (
    <Stack gap="l">
      {editing ? (
        <>
          <Stack row gap="s">
            {add}
            <IconButton
              icon={<UndoIcon />}
              label="元に戻す"
              disabled={undo === null}
              onClick={() => undo?.()}
            />
            <IconButton
              icon={<RedoIcon />}
              label="やり直す"
              disabled={redo === null}
              onClick={() => redo?.()}
            />
          </Stack>
          <Notice>
            左上のつまみで並べ替えて、×
            で外す。大きさは、広い画面なら右下の角で変える。つまみを押すと、ボタンでも動かせる。
          </Notice>
        </>
      ) : null}
      <div ref={box} class="board">
        <Dashboard
          label={name}
          items={panels.map((panel) => ({ ...panel, title: titleOf(panel.id, screen.branch) }))}
          editing={editing}
          enlargeable
          onChange={save}
          empty={
            <Empty title="まだパネルが無い" actions={editing ? undefined : add}>
              見たい数字やグラフを、1 つずつ足していく
            </Empty>
          }
        >
          {({ id }) => <Panel id={id} />}
        </Dashboard>
      </div>
      <CommandPalette
        open={isAdding}
        onClose={() => setIsAdding(false)}
        title="パネルを足す"
        searchLabel="名前や中身で探す"
        commands={missing.map((panel) => ({
          ...panel,
          onRun: () => {
            step([...panels, placeFor(panel.id)]);
            setAdded(panel.id);
            toast(`「${panel.title}」を最後に足した`);
          },
        }))}
        countText={(count) => (count === 0 ? '合うパネルが無い' : `${count}個`)}
      />
    </Stack>
  );
}
