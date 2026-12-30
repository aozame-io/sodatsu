/** ボード 1 枚。見るときと、並べ替えたり足したりするときの両方。 */
import { Dashboard, type DashboardItem } from '@najimu/dashboard/preact';
import {
  CopyIcon,
  PlusIcon,
  RedoIcon,
  SettingsIcon,
  TableIcon,
  TextLtrIcon,
  UndoIcon,
} from '@najimu/icons/preact';
import {
  Button,
  CommandPalette,
  Empty,
  IconButton,
  Notice,
  Stack,
  useToast,
} from '@najimu/ui/preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';

import { narrowed } from '../bi/filter.ts';
import type { Filter } from '../bi/query.ts';
import { tableAbout } from '../bi/table.ts';
import { changePanel, copyPanel, keyed, returnPanel } from '../view/boards.ts';
import { PULLS_QUERY, reachOf } from '../view/narrow.ts';
import { spanName } from '../view/term.ts';
import { keyOf, type PanelPlace, panelsOf } from '../view/view.ts';
import { BoardFilters } from './boardFilters.tsx';
import { shortName, useApp } from './context.ts';
import { Panel } from './panel.tsx';
import { aboutOf, isMetric, nameFor, placeOf, pluginOf, titleOf } from './panelNames.tsx';
import { PanelSettings } from './panelSettings.tsx';
import { useSteps } from './useSteps.ts';

type Props = {
  name: string;
  panels: readonly PanelPlace[];
  filters: readonly Filter[];
  editing: boolean;
  onChange: (panels: readonly PanelPlace[]) => void;
  onFilters: (filters: Filter[]) => void;
};

/** 題名の下に、このパネルだけの期間とリポジトリを書く。ページの期間と違うことに気づけるように */
function aboutScope(
  { hours, repo }: PanelPlace,
  repos: readonly { name: string }[],
): { description?: string } {
  const parts = [
    ...(repo === undefined ? [] : [shortName(repo, repos)]),
    ...(hours === undefined ? [] : [`いつも直近${spanName(hours)}`]),
  ];
  return parts.length === 0 ? {} : { description: parts.join('、') };
}

export function BoardBody({ name, panels, filters, editing, onChange, onFilters }: Props) {
  const { screen, links } = useApp();
  const toast = useToast();
  const [isAdding, setIsAdding] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const [added, setAdded] = useState<string | null>(null);
  /** 設定を開いているパネル */
  const [chosen, setChosen] = useState<string | null>(null);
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

  // 続けて押しても古いほうが動かないよう、描いたらすぐ付け替える
  useLayoutEffect(() => {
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

  const remove = (panel: PanelPlace): void => {
    const at = panels.indexOf(panel);
    step(panels.filter((one) => one !== panel));
    toast(`「${nameFor(panel, screen.branch)}」を外した`, {
      action: {
        label: '元に戻す',
        onPress: () => nowRef.current.step(returnPanel(nowRef.current.panels, panel, at)),
      },
    });
  };
  /** Dashboard が返すのは、並びと大きさ。ほかの設定は、元のパネルから取る */
  const save = (list: readonly DashboardItem[]): void => {
    const gone = panels.find((panel) => !list.some(({ id }) => id === keyOf(panel)));
    if (gone !== undefined) {
      remove(gone);
      return;
    }
    step(
      list.flatMap(({ id: key, width, height }) =>
        changePanel(
          panels.filter((panel) => keyOf(panel) === key),
          key,
          { width, height },
        ),
      ),
    );
  };
  const copy = (key: string): void => {
    const [next, made] = copyPanel(panels, key);
    step(next);
    setAdded(made);
    setChosen(made);
  };
  const open = panels.find((panel) => keyOf(panel) === chosen);
  const addPanel = (panel: PanelPlace): void => {
    const made = keyed(panels, panel);
    step([...panels, made]);
    setAdded(keyOf(made));
    toast(`「${nameFor(panel, screen.branch)}」を最後に足した`);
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
      <BoardFilters
        queries={[
          ...panels.flatMap(({ query }) => query ?? []),
          ...(panels.some(({ id }) => reachOf(id) === 'pull') ? [PULLS_QUERY] : []),
        ]}
        filters={filters}
        onChange={onFilters}
      />
      <div ref={box} class="board">
        <Dashboard
          label={name}
          items={panels.map((panel) => ({
            id: keyOf(panel),
            panel,
            ...(panel.width === undefined ? {} : { width: panel.width }),
            ...(panel.height === undefined ? {} : { height: panel.height }),
            title: nameFor(panel, screen.branch),
            ...aboutScope(panel, links.repos),
          }))}
          editing={editing}
          enlargeable
          onChange={save}
          empty={
            <Empty title="まだパネルが無い" actions={editing ? undefined : add}>
              見たい数字やグラフを、1 つずつ足していく
            </Empty>
          }
        >
          {({ id: key, title, panel }) => (
            <Stack gap="m">
              {editing ? (
                <Stack row gap="s">
                  <Button size="s" aria-label={`「${title}」の設定`} onClick={() => setChosen(key)}>
                    <SettingsIcon /> 設定
                  </Button>
                  <Button size="s" aria-label={`「${title}」を複製`} onClick={() => copy(key)}>
                    <CopyIcon /> 複製
                  </Button>
                </Stack>
              ) : null}
              <Panel
                panel={panel}
                filters={filters}
                onNarrow={(more) => onFilters(narrowed(filters, more))}
              />
            </Stack>
          )}
        </Dashboard>
      </div>
      {open === undefined ? null : (
        <PanelSettings
          key={keyOf(open)}
          panel={open}
          onChange={(change) =>
            step(
              changePanel(panels, keyOf(open), change),
              `${keyOf(open)} ${Object.keys(change).join(' ')}`,
            )
          }
          onRemove={() => {
            setChosen(null);
            remove(open);
          }}
          onClose={() => setChosen(null)}
        />
      )}
      <CommandPalette
        open={isAdding}
        onClose={() => setIsAdding(false)}
        title="パネルを足す"
        searchLabel="名前や中身で探す"
        commands={[
          ...missing.map((panel) => ({
            ...panel,
            onRun: () =>
              addPanel({
                id: panel.id,
                ...(isMetric(panel.id) ? {} : { width: pluginOf(panel.id) === null ? 2 : 4 }),
              }),
          })),
          {
            id: 'text:new',
            title: '文章',
            group: '自分で書く',
            icon: <TextLtrIcon />,
            description: '見方や約束を書いておく',
            onRun: () =>
              addPanel({
                id: 'text:new',
                title: '文章',
                width: 2,
                text: '設定を開いて、ここに書く。',
              }),
          },
          ...screen.tables
            .map((table) => ({ ...table, about: tableAbout(table) }))
            .map(({ id, title, about, time }) => ({
              id: `data:${id}`,
              title: `${title}の数`,
              group: '表から作る',
              icon: <TableIcon />,
              description: about,
              onRun: () =>
                addPanel({
                  id: `data:${id}`,
                  title: `${title}の数`,
                  width: 2,
                  look: time === undefined ? 'number' : 'bar',
                  query: {
                    table: id,
                    measure: { how: 'count' },
                    ...(time === undefined ? {} : { by: time }),
                  },
                }),
            })),
        ]}
        countText={(count) => (count === 0 ? '合うパネルが無い' : `${count}個`)}
      />
    </Stack>
  );
}
