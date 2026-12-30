/** ボード: 見る人がパネルを選んで並べる。画面で変えた形は、そのまま設定ファイルになる。 */
import { Dashboard } from '@najimu/dashboard/preact';
import { EllipsisIcon, PlusIcon, ResetIcon, SettingsIcon, SlidersIcon } from '@najimu/icons/preact';
import {
  Button,
  CommandPalette,
  Drawer,
  Empty,
  Menu,
  MenuItem,
  MenuSeparator,
  Muted,
  Notice,
  Stack,
  useToast,
} from '@najimu/ui/preact';
import { useState } from 'preact/hooks';

import { type PanelPlace, panelsOf, type View, viewText } from '../view/view.ts';
import { useApp } from './context.ts';
import { Head } from './head.tsx';
import { Panel } from './panel.tsx';
import { titleOf, isMetric, aboutOf, placeOf, pluginOf } from './panelNames.tsx';
import { Limits, Goals, ConfigFile } from './settings.tsx';
import { TermPicker } from './termPicker.tsx';

export function BoardView() {
  const { screen, view, saveView } = useApp();
  const initial = screen.view;
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const change = (next: View, said: string): void => {
    const before = view;
    saveView(next);
    toast(said, { action: { label: '元に戻す', onPress: () => saveView(before) } });
  };
  const changed = viewText(view) !== viewText(initial);
  const items = view.panels.map((panel) => ({
    ...panel,
    title: titleOf(panel.id, screen.branch),
    titleHidden: isMetric(panel.id),
  }));
  const save = (list: readonly PanelPlace[]): void =>
    saveView({
      ...view,
      panels: list.map(({ id, width, height }) => ({
        id,
        ...(width === undefined ? {} : { width }),
        ...(height === undefined ? {} : { height }),
      })),
    });
  const missing = panelsOf({ ...screen.choices, plugins: screen.choices.shown })
    .filter((id) => !view.panels.some((p) => p.id === id))
    .map((id) => ({ id, title: titleOf(id, screen.branch), ...aboutOf(id) }));
  return (
    <Stack gap="xl">
      <Head title="ボード" lead="見たい数字だけを、自分で並べる。変えた形は、この端末だけに残る。">
        <Stack row gap="m">
          <TermPicker />
          <Button emphasis={editing ? 'strong' : 'normal'} onClick={() => setEditing(!editing)}>
            {editing ? '並べ終わった' : '並べ替える'}
          </Button>
          <Button opens="add-panel">
            <PlusIcon /> パネルを足す
          </Button>
          <Menu label="ほかの操作" icon={<EllipsisIcon />}>
            <MenuItem title="境目と目標" icon={<SlidersIcon />} opens="limits" />
            <MenuItem title="設定ファイル" icon={<SettingsIcon />} opens="config" />
            {changed ? (
              <>
                <MenuSeparator />
                <MenuItem
                  title="最初の形に戻す"
                  icon={<ResetIcon />}
                  onClick={() => change(initial, '最初の形に戻した')}
                />
              </>
            ) : null}
          </Menu>
        </Stack>
      </Head>
      {editing ? (
        <Notice>
          左上のつまみで並べ替えて、× で外す。広い画面なら、右下の角で大きさも変えられる。
        </Notice>
      ) : null}
      <Dashboard
        label="自分のボード"
        items={items}
        editing={editing}
        onChange={save}
        empty={<Empty title="パネルが無い">「パネルを足す」から選ぶ</Empty>}
      >
        {({ id }) => <Panel id={id} />}
      </Dashboard>
      {screen.repo === null ? (
        <Muted>
          「全体」は、全部のリポジトリの PR と CI を合わせて数え直したもの。PR
          の多いリポジトリに寄る。
        </Muted>
      ) : null}

      <CommandPalette
        id="add-panel"
        title="パネルを足す"
        searchLabel="名前や中身で探す"
        commands={missing
          .toSorted((x, y) => placeOf(x.group) - placeOf(y.group))
          .map((panel) => ({
            ...panel,
            onRun: () =>
              change(
                {
                  ...view,
                  panels: [
                    ...view.panels,
                    {
                      id: panel.id,
                      ...(isMetric(panel.id) ? {} : { width: pluginOf(panel.id) === null ? 2 : 4 }),
                    },
                  ],
                },
                `「${panel.title}」を最後に足した`,
              ),
          }))}
        countText={(count) => (count === 0 ? '合うパネルが無い' : `${count}個`)}
      />
      <Drawer id="limits" side="bottom" title="境目と目標" closeLabel="閉じる">
        <Stack gap="xl">
          <Limits />
          <Goals />
        </Stack>
      </Drawer>
      <Drawer id="config" side="bottom" title="設定ファイル" closeLabel="閉じる">
        <ConfigFile />
      </Drawer>
    </Stack>
  );
}
