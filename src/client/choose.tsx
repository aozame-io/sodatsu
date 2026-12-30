/** 一覧から 1 つを選ぶ欄。 */
import { FormField, Select } from '@najimu/ui/preact';

type Props<T extends string> = {
  label: string;
  hint?: string;
  value: T | '';
  items: readonly { id: T; title: string }[];
  /** 選ばないときの言葉。書くと、選ばないこともできる */
  none?: string;
  onPick: (id: T | undefined) => void;
};
export function Choose<T extends string>({ label, hint, value, items, none, onPick }: Props<T>) {
  return (
    <FormField label={label} {...(hint === undefined ? {} : { hint })}>
      {(control) => (
        <Select
          {...control}
          value={value}
          onChange={(event) => {
            const { value: id } = event.currentTarget;
            onPick(items.find((item) => item.id === id)?.id);
          }}
        >
          {none === undefined ? null : <option value="">{none}</option>}
          {/* 表が変わって無くなった列。黙って別のものに見せない */}
          {value === '' || items.some(({ id }) => id === value) ? null : (
            <option value={value}>{value}（無い）</option>
          )}
          {items.map(({ id, title }) => (
            <option key={id} value={id}>
              {title}
            </option>
          ))}
        </Select>
      )}
    </FormField>
  );
}
