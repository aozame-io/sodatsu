/** ボードの「…」。渡す、書き出す、消すなど、たまにしか使わないもの。 */
import {
  EllipsisIcon,
  ResetIcon,
  SettingsIcon,
  ShareIcon,
  SlidersIcon,
  TrashIcon,
} from '@najimu/icons/preact';
import { Menu, MenuItem, MenuSeparator } from '@najimu/ui/preact';

import { BoardSaveItems } from './saveMenu.tsx';

type Props = {
  title: string;
  onShare: () => void;
  /** 自分で作ったボードだけ */
  onRemove?: () => void;
  /** 付いてくるボードを変えたときだけ */
  onReset?: () => void;
};
export function BoardMenu({ title, onShare, onRemove, onReset }: Props) {
  return (
    <Menu label="ほかの操作" icon={<EllipsisIcon />}>
      <MenuItem title="このボードを渡す" icon={<ShareIcon />} onClick={onShare} />
      <MenuItem title="境目と目標" icon={<SlidersIcon />} opens="limits" />
      <MenuItem title="設定ファイル" icon={<SettingsIcon />} opens="config" />
      <MenuSeparator />
      <BoardSaveItems title={title} part={() => document.querySelector<HTMLElement>('.board')} />
      {onRemove === undefined && onReset === undefined ? null : <MenuSeparator />}
      {onRemove === undefined ? null : (
        <MenuItem title="このボードを消す" tone="danger" icon={<TrashIcon />} onClick={onRemove} />
      )}
      {onReset === undefined ? null : (
        <MenuItem title="最初の形に戻す" icon={<ResetIcon />} onClick={onReset} />
      )}
    </Menu>
  );
}
