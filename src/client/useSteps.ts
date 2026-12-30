/** 変えた順を覚えて、1 つずつ戻したり、やり直したりする。 */
import { useState } from 'preact/hooks';

/** 戻れる数 */
const MOST = 100;

export function useSteps<T>(now: T, onChange: (next: T) => void) {
  const [kept, setKept] = useState<{
    past: readonly T[];
    next: readonly T[];
    /** 最後に変えたもの。題名を打つ間は、1 文字ずつではなく 1 回と数える */
    about: string | null;
  }>({ past: [], next: [], about: null });
  const { past, next } = kept;
  const [before] = past.slice(-1);
  const [after] = next;
  return {
    step: (to: T, about: string | null = null): void => {
      const isSame = about !== null && about === kept.about && past.length > 0;
      setKept({ past: isSame ? past : [...past, now].slice(-MOST), next: [], about });
      onChange(to);
    },
    undo:
      before === undefined
        ? null
        : () => {
            setKept({ past: past.slice(0, -1), next: [now, ...next], about: null });
            onChange(before);
          },
    redo:
      after === undefined
        ? null
        : () => {
            setKept({ past: [...past, now], next: next.slice(1), about: null });
            onChange(after);
          },
  };
}
