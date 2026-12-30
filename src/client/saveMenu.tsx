/** 書き出すメニュー。どれもブラウザの中だけで作り、どこにも送らない。 */
import {
  CopyIcon,
  DownloadIcon,
  FileTextIcon,
  ImageIcon,
  PrinterIcon,
  TableIcon,
} from '@najimu/icons/preact';
import { Menu, MenuItem, MenuSeparator, saveFile, useCopy, useToast } from '@najimu/ui/preact';

import {
  csvOf,
  fileName,
  jsonOf,
  markdownOf,
  rawSheet,
  type Sheet,
  sheetOf,
  tsvOf,
  usedRows,
} from '../bi/files.ts';
import { useApp } from './context.ts';
import type { LookProps } from './lookParts.ts';
import { pictureOf } from './picture.ts';

const save = (text: string, type: string, name: string): void =>
  saveFile(new Blob([text], { type: `${type};charset=utf-8` }), name);

function usePicture(): (part: HTMLElement | null, title: string) => Promise<void> {
  const toast = useToast();
  return async (part, title) => {
    if (part === null) return;
    try {
      saveFile(await pictureOf(part, title), fileName(title, 'png'));
    } catch {
      toast('このブラウザでは画像にできなかった。印刷から PDF にはできる');
    }
  };
}

type Props = Pick<LookProps, 'answer' | 'source' | 'title'> & {
  /** 画像にする所 */
  part: () => HTMLElement | null;
};
export function SaveMenu({ answer, source, title, part }: Props) {
  const { tz } = useApp().screen;
  const toast = useToast();
  const { copy } = useCopy({
    onCopy: () => toast('コピーした'),
    onError: () => toast('コピーできなかった'),
  });
  const picture = usePicture();
  const sheet = (): Sheet => sheetOf(answer, tz, title);
  return (
    <Menu label={`「${title}」を書き出す`} icon={<DownloadIcon />} align="end">
      <MenuItem
        title="CSV"
        icon={<TableIcon />}
        onClick={() => save(csvOf(sheet()), 'text/csv', fileName(title, 'csv'))}
      />
      <MenuItem
        title="JSON"
        icon={<FileTextIcon />}
        onClick={() => save(jsonOf(title, sheet()), 'application/json', fileName(title, 'json'))}
      />
      {source === undefined ? null : (
        <MenuItem
          title="元の行の CSV"
          icon={<TableIcon />}
          onClick={() =>
            save(
              csvOf(rawSheet(source.table, usedRows(answer), tz)),
              'text/csv',
              fileName(`${title}_元の行`, 'csv'),
            )
          }
        />
      )}
      <MenuItem
        title="画像（PNG）"
        icon={<ImageIcon />}
        onClick={() => void picture(part(), title)}
      />
      <MenuSeparator />
      <MenuItem
        title="表計算に貼る形でコピー"
        icon={<CopyIcon />}
        onClick={() => copy(tsvOf(sheet()))}
      />
      <MenuItem
        title="Markdown の表でコピー"
        icon={<CopyIcon />}
        onClick={() => copy(markdownOf(sheet()))}
      />
    </Menu>
  );
}

/** ボード 1 枚を、まるごと画像か紙にする */
export function BoardSaveItems({ title, part }: { title: string; part: () => HTMLElement | null }) {
  const picture = usePicture();
  return (
    <>
      <MenuItem
        title="ボードを画像にする（PNG）"
        icon={<ImageIcon />}
        onClick={() => void picture(part(), title)}
      />
      <MenuItem title="印刷か PDF" icon={<PrinterIcon />} onClick={() => print()} />
    </>
  );
}
