/** GitHub や npm の答え（形を決められない JSON）から、値を型つきで取り出す。 */
export type Json = Record<string, unknown>;

const isJson = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
export const rec = (value: unknown): Json => (isJson(value) ? value : {});
export const list = (value: unknown): Json[] => (Array.isArray(value) ? value.map(rec) : []);
export const str = (from: Json, key: string): string => {
  const value = from[key];
  return typeof value === 'string' ? value : '';
};
export const num = (from: Json, key: string): number => {
  const value = from[key];
  return typeof value === 'number' ? value : 0;
};
/** ISO 8601 の時刻をミリ秒に。無ければ null */
export const time = (from: Json, key: string): number | null => {
  const at = Date.parse(str(from, key));
  return Number.isNaN(at) ? null : at;
};
