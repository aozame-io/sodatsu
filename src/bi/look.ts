/** 答えの見せ方の名前。描くのは src/client/looks.tsx で、ここに足したら、そちらにも要る。 */
export const LOOKS = [
  { id: 'number', title: '数字' },
  { id: 'bar', title: '棒' },
  { id: 'line', title: '折れ線' },
  { id: 'table', title: '表' },
] as const;
export type LookId = (typeof LOOKS)[number]['id'];
export const LOOK_IDS: readonly LookId[] = LOOKS.map(({ id }) => id);
