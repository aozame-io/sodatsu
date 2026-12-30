import { ENOUGH } from '../findings.ts';
import type { Checks } from '../github/links.ts';
import type { Pull } from '../github/pulls.ts';
import type { Repo } from '../github/repo.ts';
import { median, numbers, percent } from '../math.ts';
import type { Period } from '../period.ts';
import type { Cell, Panel } from '../plugin.ts';
import { minutes, short, stamp } from '../time.ts';
/** 標準のプラグインが一緒に使うもの。 */
import { amountText } from '../units.ts';

/** 割合や中央値と、それを出すのに数えた数。単位は、列の見出しに書けないとき（短い時間は分にするので）だけ渡す */
export type Counted = readonly [value: number | null, count: number, unit?: '時間'];
/** 表に書く、時間の長さ */
export const hoursCell = (value: number | null): Cell =>
  value === null ? null : amountText(value, '時間');

/**
 * リポジトリごとの行と、全体の行。全体は、元の値を合わせて計算し直す（中央値を平均しない）。
 * 3 回のうち 1 回の 33% が、200 回のうちの 10% と同じ重さに見えないように、少ない数から出したものには数を添える
 */
export function perRepo<Data>(
  title: string,
  head: readonly string[],
  all: readonly { repo: string; data: Data }[],
  row: (data: readonly Data[]) => readonly (Cell | Counted)[],
): Panel {
  const cells = (data: readonly Data[]): Cell[] =>
    row(data).map((cell) => {
      if (typeof cell !== 'object' || cell === null) return cell;
      const [value, count, unit] = cell;
      if (value === null) return null;
      if (count >= ENOUGH) return unit === undefined ? value : amountText(value, unit);
      return `${amountText(value, unit)}（${count}）`;
    });
  return {
    type: 'table',
    title,
    head: ['リポジトリ', ...head],
    rows: [
      ...all.map(({ repo, data }) => [repo, ...cells([data])]),
      ['全体', ...cells(all.map(({ data }) => data))],
    ],
  };
}

/** 機能か直しかの手がかりが、1 本にでもあるか。無ければ、0 本ではなく、見分けられない */
export const tellsKind = (rows: readonly Pick<Pull, 'kind'>[]): boolean =>
  rows.some(({ kind }) => kind !== null);
/** 種類ごとの本数。1 本も見分けられなければ null */
export const countKind = (
  rows: readonly Pick<Pull, 'kind'>[],
  wanted: Pull['kind'],
): number | null => (tellsKind(rows) ? rows.filter(({ kind }) => kind === wanted).length : null);
export const UNTOLD =
  '機能と直しは見分けられない。題名の印もラベルも無い。設定の investments に kind を書くと数えられる';

export type Merged = Pull & { merged: number };
export const mergedOf = (pulls: readonly Pull[]): Merged[] =>
  pulls.filter((pr): pr is Merged => pr.merged !== null);
export const lines = (pr: Pull): number => pr.netAdditions + pr.netDeletions;
/** 開いてからマージまでの分 */
export const wait = (pr: Merged): number => minutes(pr.created, pr.merged);

/** 一発で通った PR か。PR の CI が一度も落ちず、入れた後の既定ブランチも落とさなかった。CI が走っていなければ null */
export function firstPass(checks: Checks | undefined): boolean | null {
  const fails = checks?.fails ?? null;
  return fails === null ? null : fails === 0 && checks?.brokeMain !== true;
}

/** null を除いた中で、true の割合と、数えた数 */
export function share(values: readonly (boolean | null)[]): {
  value: number | null;
  count: number;
} {
  const known = numbers(values.map((value) => (value === null ? null : Number(value))));
  return { value: percent(known.filter((v) => v === 1).length, known.length), count: known.length };
}

/** 番号ごとの、一発で通ったか */
export async function passes(repo: Repo): Promise<Map<number, boolean | null>> {
  return new Map([...(await repo.checks())].map(([number, checks]) => [number, firstPass(checks)]));
}

/** 「73.1%（160 / 219）」。1 つも無ければ null */
export function ratio(values: readonly (boolean | null)[]): string | null {
  const known = values.filter((value) => value !== null);
  const hit = known.filter(Boolean).length;
  return known.length === 0 ? null : `${percent(hit, known.length)}%（${hit} / ${known.length}）`;
}

/** 整数に丸めた中央値 */
export function mid(values: readonly number[]): number | null {
  const value = median(values);
  return value === null ? null : Math.round(value);
}

/** 「12/30 12時」。分まで書くと、公開のレポートで、いつ作業していたかが分かりすぎる */
export const dayHour = (at: number, { tz }: Pick<Period, 'tz'>): string => short(at, 'hour', tz);
/** 「2026/12/30 12:05 の時点」 */
export const asOf = (now: number, tz: number): string =>
  `${stamp(now, tz).slice(0, 16).replaceAll('-', '/').replace('T', ' ')} の時点`;
export const dayOf = (at: number, tz: number): string =>
  stamp(at, tz).slice(0, 10).replaceAll('-', '/');
