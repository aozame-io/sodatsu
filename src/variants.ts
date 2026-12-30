/** 画面で選べる長さごとの、「指標」の中身。集めたデータは 1 回分を使い回し、パネルと文だけを作り直す。 */
import type { Period } from './period.ts';
import type { Finding, Panel, Plugin, ViewContext } from './plugin.ts';
import type { Page, Section } from './report.ts';
import { HOUR } from './time.ts';
import { spanName } from './view/term.ts';

export type Variant = {
  hours: number;
  period: Period;
  findings: Page['findings'];
  /** この長さで比べなかった訳。比べたなら空 */
  lack: string;
  /** プラグインの名前ごと。無いものは、どの長さでもレポートと同じ中身 */
  panels: Record<string, readonly Panel[]>;
};

/** 同じ時刻から見た、別の長さの期間 */
const lengthen = (period: Period, hours: number): Period => {
  const { now } = period;
  const width = hours * HOUR;
  return {
    ...period,
    last: [now - width, now],
    prev: [now - 2 * width, now - width],
    label: spanName(hours),
  };
};

export const variantsOf = (
  hours: readonly number[],
  period: Period,
  lackIn: (period: Period) => string,
): Variant[] =>
  hours.map((length) => {
    const own = lengthen(period, length);
    return { hours: length, period: own, findings: [], lack: lackIn(own), panels: {} };
  });

/** プラグインの言う「変わった所」。その前のデータがそろっていなければ、比べたものを落とす */
export const saidBy = (
  plugin: Plugin,
  data: unknown,
  context: ViewContext,
  lack: string,
): Finding[] =>
  (plugin.findings?.(data, context) ?? [])
    .filter(({ compared }) => lack === '' || compared !== true)
    .map((finding) => ({ ...finding, plugin: plugin.name }));

/** 1 つのリポジトリの、1 つのプラグインの分を足す。長さに合わせられないプラグインは、文も混ぜない */
export function fill(
  variants: readonly Variant[],
  plugin: Plugin,
  data: unknown,
  context: ViewContext,
): void {
  if (plugin.follows === undefined) return;
  variants.forEach((variant) => {
    const own = { ...context, period: variant.period };
    if (plugin.follows === 'term') variant.panels[plugin.name] = plugin.panels?.(data, own) ?? [];
    variant.findings.push(...saidBy(plugin, data, own, variant.lack));
  });
}

/** 節の数字がいつのものかを、選んだ期間と違うときに断る文。いつも合うなら空 */
export function datedOf({ follows }: Section, { label }: Period): string {
  if (follows === 'term') return '';
  return follows === 'all'
    ? '全期間か、いまの数字。期間を選んでも変わらない。'
    : `直近${label}の数字。期間を選んでも変わらない。`;
}
