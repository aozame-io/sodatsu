/** 直近とその前を比べて、大きく変わったものだけを文にする。言うのは変化までで、原因は書かない。 */
import type { Finding } from './plugin.ts';

export type Side = { value: number | null; count: number };
export type Change = {
  label: string;
  /** percent は割合（%）、amount は時間や行数や本数 */
  kind: 'percent' | 'amount';
  unit: string;
  last: Side;
  prev: Side;
  better?: 'up' | 'down';
  /** これより小さい差は、比で大きくても取り上げない（amount のとき） */
  least?: number;
  /** 何倍から取り上げるか（amount のとき）。既定は 1.5 */
  ratio?: number;
  /** count の数え方。既定は「本」 */
  counter?: string;
};

/** 比べるのに要る本数。これより少ないと、1 本の違いで 10% より大きく動く */
export const ENOUGH = 10;
const POINTS = 10;
const RATIO = 1.5;

const show = (value: number): string => value.toLocaleString('ja-JP');

export function change(c: Change, label: string): Finding | null {
  const { last, prev, counter = '本' } = c;
  if (last.count === 0 && prev.count === 0) return null;
  const counts = `直近${label} ${show(last.count)} ${counter}、その前 ${show(prev.count)} ${counter}`;
  if (last.count < ENOUGH || prev.count < ENOUGH || last.value === null || prev.value === null)
    return { tone: 'thin', text: `${c.label}は、比べるだけの数が無い（${counts}）。` };
  const diff = last.value - prev.value;
  const [low, high] = [Math.min(last.value, prev.value), Math.max(last.value, prev.value)];
  const big =
    c.kind === 'percent'
      ? Math.abs(diff) >= POINTS
      : diff !== 0 && high >= low * (c.ratio ?? RATIO) && Math.abs(diff) >= (c.least ?? 0);
  if (!big) return null;
  const up = diff > 0;
  let tone: Finding['tone'] = 'neutral';
  if (c.better !== undefined) tone = (c.better === 'up') === up ? 'good' : 'bad';
  return {
    tone,
    text: `${c.label}が、${show(prev.value)}${c.unit}から${show(last.value)}${c.unit}に${up ? '上がった' : '下がった'}（${counts}）。`,
  };
}

export const changes = (list: readonly Change[], label: string): Finding[] =>
  list.flatMap((c) => change(c, label) ?? []);
