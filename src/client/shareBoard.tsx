/** ボードを渡す。リンクかファイルにする。どちらもブラウザの中で作り、どこにも送らない。 */
import { CopyIcon, DownloadIcon } from '@najimu/icons/preact';
import {
  Button,
  Dialog,
  DialogActions,
  FormField,
  Muted,
  Notice,
  saveFile,
  Stack,
  TextField,
  useCopy,
  useToast,
} from '@najimu/ui/preact';
import { useEffect, useState } from 'preact/hooks';

import { fileName } from '../bi/files.ts';
import type { Board } from '../view/boards.ts';
import { hashOf, LONG_LINK, type Shared, sharedText } from '../view/sharing.ts';

const save = (boards: readonly Shared[], name: string): void =>
  saveFile(new Blob([sharedText(boards, 2)], { type: 'application/json' }), fileName(name, 'json'));

/** このページを、そのボードで開くリンク。作り終わるまでは空。作れないブラウザでは null */
function useLink(board: Shared): string | null {
  const [link, setLink] = useState<string | null>('');
  useEffect(() => {
    let isOpen = true;
    const make = async (): Promise<void> => {
      let made: string | null = null;
      try {
        made = `${location.href.split('#')[0]}#${await hashOf(board)}`;
      } catch {
        // 縮める機能の無い、古いブラウザ。ファイルなら渡せる
      }
      if (isOpen) setLink(made);
    };
    void make();
    return () => {
      isOpen = false;
    };
  }, [board]);
  return link;
}

type Props = {
  /** 描くたびに作り直さないもの。変わるとリンクも作り直す */
  board: Shared;
  /** 見る人が作ったボード全部 */
  own: readonly Board[];
  onClose: () => void;
};
export function ShareBoard({ board, own, onClose }: Props) {
  const link = useLink(board);
  const toast = useToast();
  const { copy } = useCopy({
    onCopy: () => toast('リンクをコピーした'),
    onError: () => toast('コピーできなかった。文字を選んでコピーする', { tone: 'warning' }),
  });
  const isLocal = location.protocol === 'file:';
  return (
    <Dialog open title={`「${board.name}」を渡す`} onClose={onClose}>
      <Stack gap="l">
        <p>
          受け取った人は、中を見てから自分のボードに足せる。渡すのは、並べ方、絞り込み、文章だけ。数字は入らず、受け取った人が開いているレポートのものが出る。
        </p>
        {isLocal || link === null ? (
          <Notice>
            {isLocal
              ? 'このレポートは手元のファイルなので、リンクでは渡せない。ファイルにして渡す。'
              : 'このブラウザではリンクを作れない。ファイルにして渡す。'}
          </Notice>
        ) : (
          <FormField
            label="リンク"
            hint="このレポートを開ける人に送る。ボードの名前、絞り込みの値、文章がリンクの中に入る。"
          >
            {(control) => (
              <Stack row gap="s">
                <TextField {...control} readOnly value={link} />
                <Button emphasis="strong" disabled={link === ''} onClick={() => copy(link)}>
                  <CopyIcon /> コピー
                </Button>
              </Stack>
            )}
          </FormField>
        )}
        {!isLocal && (link?.length ?? 0) > LONG_LINK ? (
          <Notice tone="warning">
            リンクが長いので、送る途中で切れることがある。ファイルのほうが確か。
          </Notice>
        ) : null}
        <Stack gap="s" align="start">
          <Button onClick={() => save([board], board.name)}>
            <DownloadIcon /> ファイルにする
          </Button>
          {own.length < 2 ? null : (
            <Button emphasis="quiet" onClick={() => save(own, '作ったボード')}>
              <DownloadIcon /> 作ったボード {own.length} 枚を、まとめてファイルにする
            </Button>
          )}
          <Muted>ファイルは、「ボードを作る」の「渡されたファイルから足す」で読める。</Muted>
        </Stack>
      </Stack>
      <DialogActions>
        <Button onClick={onClose}>閉じる</Button>
      </DialogActions>
    </Dialog>
  );
}
