/** 見た目の設定で使う、数字の欄と、選ぶ欄。 */
import { FormField, NumberField, Select } from '@najimu/ui/preact';

export function Amount({
  label,
  hint,
  value,
  least,
  most,
  whole = false,
  onChange,
}: {
  label: string;
  hint?: string;
  value: number | undefined;
  least?: number;
  most?: number;
  whole?: boolean;
  onChange: (value: number | undefined) => void;
}) {
  return (
    <FormField label={label} {...(hint === undefined ? {} : { hint })}>
      {(control) => (
        <NumberField
          {...control}
          value={value ?? ''}
          step={whole ? 1 : 'any'}
          {...(least === undefined ? {} : { min: least })}
          {...(most === undefined ? {} : { max: most })}
          decreaseLabel="減らす"
          increaseLabel="増やす"
          onInput={(event) => {
            const text = event.currentTarget.value;
            const next = Number(text);
            if (text === '') onChange(undefined);
            else if (
              Number.isFinite(next) &&
              (!whole || Number.isInteger(next)) &&
              next >= (least ?? next) &&
              next <= (most ?? next)
            )
              onChange(next);
          }}
        />
      )}
    </FormField>
  );
}

export function Pick({
  label,
  hint,
  value,
  options,
  onChange,
}: {
  label: string;
  hint?: string;
  value: string | undefined;
  /** 1 つ目は、決めていないとき */
  options: readonly { id: string; title: string }[];
  onChange: (id: string) => void;
}) {
  return (
    <FormField label={label} {...(hint === undefined ? {} : { hint })}>
      {(control) => (
        <Select
          {...control}
          value={value ?? ''}
          onChange={(event) => onChange(event.currentTarget.value)}
        >
          {options.map(({ id, title }) => (
            <option key={id} value={id}>
              {title}
            </option>
          ))}
        </Select>
      )}
    </FormField>
  );
}
