/** 計算の項目を足す。式を直している途中は、前の正しい式のまま待つ。 */
import { PlusIcon, TrashIcon } from '@najimu/icons/preact';
import {
  Button,
  DataList,
  Disclosure,
  FormField,
  Muted,
  Stack,
  TextArea,
  TextField,
} from '@najimu/ui/preact';
import { useState } from 'preact/hooks';

import { FORMULA_LIMIT, formulaOf } from '../bi/formula.ts';
import { FUNCTIONS } from '../bi/functions.ts';
import type { Field } from '../bi/query.ts';
import type { Column } from '../bi/table.ts';
import { messageOf } from '../errors.ts';

function errorOf(formula: string, columns: readonly Column[], tz: number): string | null {
  try {
    formulaOf(formula, columns, tz);
    return null;
  } catch (error) {
    return messageOf(error);
  }
}

type RowProps = {
  field: Field;
  /** この式から読める列 */
  columns: readonly Column[];
  tz: number;
  onChange: (field: Field) => void;
  onRemove: () => void;
};
function FieldRow({ field, columns, tz, onChange, onRemove }: RowProps) {
  const [draft, setDraft] = useState(field.formula);
  const wrong = errorOf(draft, columns, tz);
  return (
    <Stack gap="s">
      <FormField label="項目の名前">
        {(control) => (
          <TextField
            {...control}
            value={field.title}
            onInput={(event) => {
              const title = event.currentTarget.value;
              if (title.trim() !== '') onChange({ ...field, title });
            }}
          />
        )}
      </FormField>
      <FormField label="式" {...(wrong === null ? {} : { error: wrong })}>
        {(control) => (
          <TextArea
            {...control}
            code
            grows
            rows={2}
            maxLength={FORMULA_LIMIT}
            value={draft}
            onInput={(event) => {
              const formula = event.currentTarget.value;
              setDraft(formula);
              if (errorOf(formula, columns, tz) === null) onChange({ ...field, formula });
            }}
          />
        )}
      </FormField>
      <Stack row>
        <Button size="s" onClick={onRemove}>
          <TrashIcon /> 「{field.title}」を消す
        </Button>
      </Stack>
    </Stack>
  );
}

type Props = {
  fields: readonly Field[];
  /** 計算の項目を足す前の列 */
  base: readonly Column[];
  /** 足した後の列 */
  columns: readonly Column[];
  tz: number;
  onChange: (fields: Field[]) => void;
};
export function FieldRows({ fields, base, columns, tz, onChange }: Props) {
  const add = (): void => {
    const free = Array.from({ length: fields.length + 1 }, (_, i) => i + 1).find(
      (n) => !fields.some(({ id }) => id === `field${n}`),
    );
    const number = base.find(({ type }) => type === 'number');
    onChange([
      ...fields,
      {
        id: `field${free ?? fields.length + 1}`,
        title: `計算 ${free ?? fields.length + 1}`,
        formula: number === undefined ? '1' : `[${number.title}] * 1`,
      },
    ]);
  };
  return (
    <Stack gap="l">
      {fields.map((field, i) => (
        <FieldRow
          key={field.id}
          field={field}
          columns={[
            ...base,
            ...fields
              .slice(0, i)
              .flatMap(({ id }) => columns.find((column) => column.id === id) ?? []),
          ]}
          tz={tz}
          onChange={(next) => onChange(fields.with(i, next))}
          onRemove={() => onChange(fields.toSpliced(i, 1))}
        />
      ))}
      <Stack row>
        <Button size="s" onClick={add}>
          <PlusIcon /> 計算の項目を足す
        </Button>
      </Stack>
      {fields.length === 0 ? null : (
        <Disclosure title="式の書き方">
          <Stack gap="m">
            <Muted>
              列は [ ] で囲む。+ - * / % と、= != &lt; &gt; &lt;= &gt;=、and、or、not
              が使える。文字は " " で囲む。
            </Muted>
            <Muted>使える列: {base.map(({ title }) => `[${title}]`).join(' ')}</Muted>
            <DataList
              items={Object.values(FUNCTIONS).map(({ sample, about }) => ({
                name: sample,
                value: about,
              }))}
            />
          </Stack>
        </Disclosure>
      )}
    </Stack>
  );
}
