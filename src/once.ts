/** 何度呼んでも、仕事は 1 回だけする。落ちた結果も、そのまま返し続ける */
export const once = <T>(work: () => Promise<T>): (() => Promise<T>) => {
  let got: Promise<T> | undefined;
  return () => (got ??= work());
};
