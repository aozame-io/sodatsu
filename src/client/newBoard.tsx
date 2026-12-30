/** 新しいボードを作る。名前と、始まりの形を決める。 */
import { UploadIcon } from '@najimu/icons/preact';
import {
  Button,
  ChoiceCard,
  Dialog,
  DialogActions,
  Fieldset,
  FileButton,
  FormField,
  Notice,
  Stack,
  TextField,
} from '@najimu/ui/preact';
import { useState } from 'preact/hooks';

import { messageOf } from '../errors.ts';
import { type Board, freeName, freshId, NAME_LIMIT } from '../view/boards.ts';
import { readyFor } from '../view/ready.ts';
import { readShared, type Received } from '../view/sharing.ts';
import type { PanelPlace } from '../view/view.ts';
import { useApp } from './context.ts';

type Props = {
  /** いま開いているボード。写しの元になる */
  open: { name: string; panels: PanelPlace[] };
  taken: readonly string[];
  onMake: (board: Board) => void;
  /** 渡されたファイルのボードを足す */
  onTake: (received: Received) => void;
  onClose: () => void;
};
export function NewBoard({ open, taken, onMake, onTake, onClose }: Props) {
  const { screen } = useApp();
  const starts = [
    { id: 'empty', name: '新しいボード', about: '自分でパネルを足していく', panels: [] },
    ...readyFor(screen.choices, screen.tables),
    {
      id: 'copy',
      name: `${open.name}の写し`,
      about: 'いま開いているボードと同じ並びから始める',
      panels: open.panels,
    },
  ];
  const [chosen, setChosen] = useState('empty');
  // 名前を書くまでは、選んだ形の名前にしておく
  const [typed, setTyped] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const read = async (file: File | undefined): Promise<void> => {
    if (file === undefined) return;
    try {
      onTake(readShared(await file.text(), screen.choices));
    } catch (error) {
      setProblem(messageOf(error));
    }
  };
  const start = starts.find(({ id }) => id === chosen);
  const name = typed ?? freeName(start?.name ?? '', taken);
  const wrong = name.trim() === '' || name.length > NAME_LIMIT;
  return (
    <Dialog open title="ボードを作る" onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (wrong) return;
          onMake({
            id: freshId(),
            name: name.trim(),
            panels: start?.panels ?? [],
          });
        }}
      >
        <Stack gap="l">
          <Fieldset legend="始まりの形">
            <Stack gap="s">
              {starts.map(({ id, name: title, about }) => (
                <ChoiceCard
                  key={id}
                  type="radio"
                  name="start"
                  title={id === 'empty' ? '何も無い所から' : title}
                  checked={id === chosen}
                  onChange={() => setChosen(id)}
                >
                  {about}
                </ChoiceCard>
              ))}
            </Stack>
          </Fieldset>
          <FormField label="名前" limit={NAME_LIMIT}>
            {(control) => (
              <TextField
                {...control}
                value={name}
                onInput={(event) => setTyped(event.currentTarget.value)}
              />
            )}
          </FormField>
          <Stack gap="s" align="start">
            <FileButton
              emphasis="quiet"
              accept=".json,application/json"
              onFiles={([file]) => void read(file)}
              onRefuse={() => setProblem('ボードのファイル（.json）を選ぶ')}
            >
              <UploadIcon /> 渡されたファイルから足す
            </FileButton>
            {problem === null ? null : <Notice tone="danger">{problem}</Notice>}
          </Stack>
        </Stack>
        <DialogActions>
          <Button onClick={onClose}>やめる</Button>
          <Button type="submit" emphasis="strong" disabled={wrong}>
            作る
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
