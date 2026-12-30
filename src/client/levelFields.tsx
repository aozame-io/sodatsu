/** しきい値を足したり直したりする欄。 */
import { PlusIcon, TrashIcon } from '@najimu/icons/preact';
import {
  Button,
  IconButton,
  Muted,
  NumberField,
  Select,
  Stack,
  TextField,
} from '@najimu/ui/preact';

import { LABEL_LIMIT, type Level, LEVEL_LIMIT } from '../bi/style.ts';

const LEVEL_TONES: readonly { id: Level['tone']; title: string }[] = [
  { id: 'success', title: '良い' },
  { id: 'warning', title: '注意' },
  { id: 'danger', title: '悪い' },
  { id: 'neutral', title: 'どちらでもない' },
];
export function Levels({
  levels,
  onChange,
}: {
  levels: readonly Level[];
  onChange: (levels: Level[] | undefined) => void;
}) {
  const save = (next: Level[]): void => onChange(next.length === 0 ? undefined : next);
  const put = (at: number, change: Partial<Level>): void =>
    save(levels.map((level, i) => (i === at ? { ...level, ...change } : level)));
  return (
    <Stack gap="s">
      <Muted>しきい値。数字がここから上のとき、言葉と色を付ける</Muted>
      {levels.map((level, i) => (
        // oxlint-disable-next-line react/no-array-index-key -- 打っている間に数字が変わるので、値では見分けられない
        <Stack key={i} row gap="s">
          <NumberField
            aria-label={`${i + 1}つ目のしきい値`}
            step="any"
            value={level.from}
            decreaseLabel="減らす"
            increaseLabel="増やす"
            onInput={(event) => {
              const { value } = event.currentTarget;
              if (value !== '' && Number.isFinite(Number(value))) put(i, { from: Number(value) });
            }}
          />
          <TextField
            aria-label={`${i + 1}つ目の言葉`}
            value={level.label}
            maxLength={LABEL_LIMIT}
            onInput={(event) => {
              // 消している途中。言葉の無いしきい値は作らない
              const { value } = event.currentTarget;
              if (value.trim() !== '') put(i, { label: value });
            }}
          />
          <Select
            aria-label={`${i + 1}つ目の意味`}
            value={level.tone}
            onChange={(event) => {
              const tone = LEVEL_TONES.find(({ id }) => id === event.currentTarget.value);
              if (tone !== undefined) put(i, { tone: tone.id });
            }}
          >
            {LEVEL_TONES.map(({ id, title }) => (
              <option key={id} value={id}>
                {title}
              </option>
            ))}
          </Select>
          <IconButton
            icon={<TrashIcon />}
            label={`${i + 1}つ目のしきい値を消す`}
            onClick={() => save(levels.filter((_, k) => k !== i))}
          />
        </Stack>
      ))}
      {levels.length >= LEVEL_LIMIT ? null : (
        <Stack row>
          <Button
            size="s"
            onClick={() =>
              save([...levels, { from: levels.at(-1)?.from ?? 0, label: '注意', tone: 'warning' }])
            }
          >
            <PlusIcon /> しきい値を足す
          </Button>
        </Stack>
      )}
    </Stack>
  );
}
