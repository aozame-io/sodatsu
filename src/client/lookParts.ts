/** 見せ方が一緒に使う、渡すものの形と、色と高さ。 */
import type { Answer } from '../bi/answer.ts';
import type { LookId } from '../bi/look.ts';
import type { Counted } from '../bi/shape.ts';
import type { Level, LookStyle } from '../bi/style.ts';
import type { Table } from '../bi/table.ts';
import type { Happened } from '../view/events.ts';

export type LookProps = {
  look: LookId;
  answer: Answer;
  query: Counted;
  /** 答えの元の表 */
  source?: { table: Table } | undefined;
  style?: Readonly<Record<string, unknown>> | undefined;
  title: string;
  /** 時間が横の軸のグラフに、印を付ける出来事 */
  happened?: readonly Happened[] | undefined;
  /** 押した所の、元の行の番号 */
  onOpen?: ((rows: readonly number[]) => void) | undefined;
};
/** 整えたあとに、1 つずつの見せ方へ渡すもの */
export type DrawProps = Omit<LookProps, 'look' | 'query' | 'style'> & {
  /** 前の期間の系列だけの答え。組の並びは answer と同じ */
  before?: Answer | undefined;
  style: LookStyle;
  adds: boolean;
  write: (value: number) => string;
};

export const GREY = { light: '#8a8a8a', dark: '#7d7d7d' };
export const TONE_COLOR: Readonly<Record<Level['tone'], string>> = {
  success: 'var(--najimu-success)',
  warning: 'var(--najimu-warning)',
  danger: 'var(--najimu-danger)',
  neutral: 'var(--najimu-input-border)',
};
const HEIGHTS = { low: 120, normal: 200, high: 320 };
export const heightOf = ({ height }: LookStyle): number => HEIGHTS[height ?? 'normal'];
