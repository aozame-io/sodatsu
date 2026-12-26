/** 必ずあるはずの値を取り出す。無ければ、そこでテストを落とす */
export function must<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error('あるはずの値が無い');
  return value;
}
