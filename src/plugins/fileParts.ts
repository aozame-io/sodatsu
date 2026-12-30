/** ファイルを見せるときに、いくつかの指標で一緒に使うもの。 */
import type { TreeFileData } from '../data/types.ts';
import { sum } from '../math.ts';
import { DAY, stamp } from '../time.ts';

/** 1.2 MB の形。1 KB は 1000 バイト */
export function bytesText(bytes: number): string {
  const step = [
    [1e9, 'GB'],
    [1e6, 'MB'],
    [1e3, 'KB'],
  ] as const;
  // 999,950 を「1000 KB」と書かないように、丸めた後で決める
  const [size, unit] = step.find(([one]) => Math.abs(bytes) >= one * 0.99995) ?? [1, 'バイト'];
  return `${(Math.round((bytes / size) * 10) / 10).toLocaleString('ja-JP')} ${unit}`;
}
export const kilo = (bytes: number): number => Math.round(bytes / 100) / 10;
/** グラフ 1 枚の単位と、その単位に直す関数。10 MB からは MB にする */
export const weightUnit = (all: readonly number[]): [unit: string, (bytes: number) => number] =>
  all.some((bytes) => bytes >= 1e7)
    ? ['MB', (bytes) => Math.round(bytes / 1e5) / 10]
    : ['KB', kilo];

export type Total = { files: number; lines: number; bytes: number };
export const totalOf = (files: readonly Pick<TreeFileData, 'bytes' | 'lines'>[]): Total => ({
  files: files.length,
  lines: sum(files.map(({ lines }) => lines ?? 0)),
  bytes: sum(files.map(({ bytes }) => bytes)),
});

/** 多い順。同じなら名前の順 */
export const heaviest = <T extends { path: string }>(
  files: readonly T[],
  weight: (file: T) => number,
): T[] => files.toSorted((a, b) => weight(b) - weight(a) || (a.path < b.path ? -1 : 1));

/** 分けた後の行の数の目安 */
const FOLDERS = 15;
/** フォルダに分ける。大きなフォルダは、中のフォルダに分け直す */
export function foldersOf<T extends { path: string }>(
  files: readonly T[],
  weight: (file: T) => number,
): { folder: string; files: T[] }[] {
  const split = (own: readonly T[], under: string): { folder: string; files: T[] }[] =>
    [
      ...Map.groupBy(own, ({ path }) => {
        const slash = path.indexOf('/', under.length);
        return slash === -1 ? under : path.slice(0, slash + 1);
      }),
    ].map(([folder, mine]) => ({ folder, files: mine }));
  const whole = sum(files.map(weight));
  let rows = split(files, '');
  // oxlint-disable-next-line no-restricted-syntax -- 分け直した結果を見て、次に分けるものを決める
  while (rows.length < FOLDERS) {
    const big = rows.find(
      (row) =>
        sum(row.files.map(weight)) > whole / 4 &&
        row.files.some(({ path }) => path.includes('/', row.folder.length)),
    );
    if (big === undefined) break;
    const inner = split(big.files, big.folder);
    rows = [...rows.filter((row) => row !== big), ...inner];
  }
  return rows.toSorted((a, b) => sum(b.files.map(weight)) - sum(a.files.map(weight)));
}

/** 推移の点の数。版ごとに全部のファイルを数えるので、多くしすぎない */
const POINTS = 24;
/** 最初から今までを、日の倍数で等しく分けた時刻。最後は今 */
export function moments(from: number, now: number): number[] {
  const width = Math.max(DAY, Math.ceil((now - from) / POINTS / DAY) * DAY);
  const count = Math.min(POINTS, Math.max(1, Math.ceil((now - from) / width)));
  return Array.from({ length: count + 1 }, (_, i) => now - (count - i) * width).filter(
    (at) => at >= from,
  );
}
/** グラフの目盛り。1 年を越えるなら年も書く */
export const momentText = (at: number, first: number, now: number, tz: number): string =>
  stamp(at, tz)
    .slice(now - first > 365 * DAY ? 2 : 5, 10)
    .replaceAll('-', '/');
