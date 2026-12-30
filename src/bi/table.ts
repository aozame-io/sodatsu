/** データの表。プラグインが出し、問い合わせ（query.ts）が読む。 */
export type Value = string | number | boolean | null;
export type Column = {
  id: string;
  title: string;
  type: 'text' | 'number' | 'time' | 'flag';
  unit?: string;
};
export type Table = {
  id: string;
  title: string;
  about: string;
  columns: Column[];
  time?: string;
  link?: string;
  rows: Value[][];
};
