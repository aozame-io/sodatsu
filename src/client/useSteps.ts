/** 変えた順を覚えて、1 つずつ戻したり、やり直したりする。 */
import { useState } from 'preact/hooks';

/** 戻れる数 */
const MOST = 100;

export function useSteps<T>(now: T, onChange: (next: T) => void) {
  const [kept, setKept] = useState<{ past: readonly T[]; next: readonly T[] }>({
    past: [],
    next: [],
  });
  const { past, next } = kept;
  const [before] = past.slice(-1);
  const [after] = next;
  return {
    step: (to: T): void => {
      setKept({ past: [...past, now].slice(-MOST), next: [] });
      onChange(to);
    },
    undo:
      before === undefined
        ? null
        : () => {
            setKept({ past: past.slice(0, -1), next: [now, ...next] });
            onChange(before);
          },
    redo:
      after === undefined
        ? null
        : () => {
            setKept({ past: [...past, now], next: next.slice(1) });
            onChange(after);
          },
  };
}
