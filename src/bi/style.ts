/** グラフの見た目の設定。並び順、上限、累計は、数え方のほう（query.ts）で決める。 */
import { rec } from '../json.ts';

const TONES = ['success', 'warning', 'danger', 'neutral'] as const;
/** from から上の数字に付ける、言葉と色。色だけでは分からない人がいるので、言葉は必ず要る */
export type Level = { from: number; label: string; tone: (typeof TONES)[number] };
const BETTERS = ['up', 'down'] as const;
const HEIGHTS = ['low', 'high'] as const;

export type LookStyle = {
  /** 目標の線 */
  goal?: number;
  /** 増えるのと減るのの、どちらが良いか。省くと、増減に良し悪しを付けない */
  better?: (typeof BETTERS)[number];
  levels?: Level[];
  /** 前の何個かとの平均の線（移動平均） */
  average?: number;
  /** 全体の傾きの線 */
  trend?: boolean;
  /** 小さいものから大きいものまで見えるように、目盛りを 1、10、100 と進める */
  log?: boolean;
  /** 小数のけた */
  digits?: number;
  min?: number;
  max?: number;
  height?: (typeof HEIGHTS)[number];
  /** 元の行を使う見せ方の、横と縦の列 */
  x?: string;
  y?: string;
  /** 一覧に出す列 */
  columns?: string[];
};

export const LEVEL_LIMIT = 6;
export const LABEL_LIMIT = 20;
const COLUMN_LIMIT = 30;
export const AVERAGE_LIMIT = 90;

const numberOf = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined;
const wholeOf = (value: unknown, min: number, max: number): number | undefined => {
  const found = numberOf(value);
  return found !== undefined && Number.isInteger(found) && found >= min && found <= max
    ? found
    : undefined;
};
const oneOf = <T extends string>(value: unknown, all: readonly T[]): T | undefined =>
  all.find((one) => one === value);
const textOf = (value: unknown, limit: number): string | undefined =>
  typeof value === 'string' && value.trim() !== '' ? value.slice(0, limit) : undefined;

function levelsOf(value: unknown): Level[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const levels = value.slice(0, LEVEL_LIMIT).flatMap((one: unknown): Level[] => {
    if (typeof one !== 'object' || one === null) return [];
    const given = rec(one);
    const from = numberOf(given['from']);
    const label = textOf(given['label'], LABEL_LIMIT);
    const tone = oneOf(given['tone'], TONES);
    return from === undefined || label === undefined || tone === undefined
      ? []
      : [{ from, label, tone }];
  });
  return levels.length === 0 ? undefined : levels.toSorted((a, b) => a.from - b.from);
}
function columnsOf(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const columns = value.filter((one) => typeof one === 'string').slice(0, COLUMN_LIMIT);
  return columns.length === 0 ? undefined : columns;
}

/** 保存したものや設定ファイルから読む。知らないものと、おかしな値は捨てる。残りはそのまま使える */
export function styleFrom(value: unknown): LookStyle {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {};
  const given = rec(value);
  const found: { [K in keyof LookStyle]: LookStyle[K] | undefined } = {
    goal: numberOf(given['goal']),
    better: oneOf(given['better'], BETTERS),
    levels: levelsOf(given['levels']),
    average: wholeOf(given['average'], 2, AVERAGE_LIMIT),
    trend: given['trend'] === true ? true : undefined,
    log: given['log'] === true ? true : undefined,
    digits: wholeOf(given['digits'], 0, 4),
    min: numberOf(given['min']),
    max: numberOf(given['max']),
    height: oneOf(given['height'], HEIGHTS),
    x: textOf(given['x'], 100),
    y: textOf(given['y'], 100),
    columns: columnsOf(given['columns']),
  };
  return Object.fromEntries(Object.entries(found).filter(([, one]) => one !== undefined));
}

/** その数字が入る段。いちばん下の段より小さければ、段は無い */
export const levelOf = (
  levels: readonly Level[] | undefined,
  value: number | null,
): Level | null =>
  value === null ? null : (levels?.findLast(({ from }) => value >= from) ?? null);
