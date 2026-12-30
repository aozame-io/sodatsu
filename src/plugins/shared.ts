import { ENOUGH } from '../findings.ts';
import type { Checks } from '../github/links.ts';
import type { Pull } from '../github/pulls.ts';
import type { Repo } from '../github/repo.ts';
import { median, numbers, percent, round1, roundHours } from '../math.ts';
import type { Period, Span } from '../period.ts';
import type { Cell, Panel } from '../plugin.ts';
import { DAY, floor, HOUR, minutes, short, stamp, steps } from '../time.ts';
/** 標準のプラグインが一緒に使うもの。 */
import { amountText, lengthText } from '../units.ts';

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
export const lines = (pr: Pick<Pull, 'netAdditions' | 'netDeletions'>): number =>
  pr.netAdditions + pr.netDeletions;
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
export const runUrl = (repo: string, id: number): string =>
  `https://github.com/${repo}/actions/runs/${id}`;
export const dayOf = (at: number, tz: number): string =>
  stamp(at, tz).slice(0, 10).replaceAll('-', '/');

/** 表に書く、2 つの時刻の間の長さ。42分、4時間11分、2日6時間 */
export const spanCell = (from: number, to: number): string =>
  lengthText(Math.max(0, minutes(from, to)), true);
/** 長さの数字（ミリ秒）。1 日に届かなければ、0日に見えないように時間で出す */
export const spanStat = (ms: number | null): { value: number | null; unit: '日' | '時間' } =>
  ms !== null && ms < DAY
    ? { value: roundHours(ms / HOUR), unit: '時間' }
    : { value: ms === null ? null : round1(ms / DAY), unit: '日' };

/** グラフの横に並べる数の上限。長い期間でも、これくらいにまとめる */
const MOST_TICKS = 60;
/** first から今までを、同じ幅に切る。端は、時か日の境目にそろえる。label は 1 つ分の幅の名前 */
export function grid(
  first: number,
  { now, bucket, tz }: Pick<Period, 'now' | 'bucket' | 'tz'>,
): { ticks: { label: string; span: Span }[]; label: string } {
  // 何年分もある一覧を、時間で刻まない
  const unit = bucket === 'hour' && now - first <= 7 * DAY ? 'hour' : 'day';
  const size = unit === 'hour' ? HOUR : DAY;
  const from = floor(first, unit, tz);
  const least = Math.ceil((now - from) / size / MOST_TICKS);
  // 日で切るときは、1 日か、週の倍数にする
  const times = unit === 'hour' || least <= 1 ? Math.max(1, least) : Math.ceil(least / 7) * 7;
  const name = unit === 'hour' ? `${times}時間` : times === 1 ? '1日' : `${times / 7}週間`;
  return {
    // 境目ちょうどのものを、前の区切りに入れない（inside は始まりを含まない）
    ticks: steps(from, now, times * size).map((at) => ({
      label: short(at, unit, tz),
      span: [at - 1, at + times * size - 1],
    })),
    label: name,
  };
}
