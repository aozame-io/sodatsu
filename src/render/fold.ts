/** 「指標」の節の見出し。たたんだままでも、いちばん大事な数字と、変わった所の数が分かるようにする。 */
import { Badge, Heading, Muted, Stack } from '@najimu/ui/preact';
import { type ComponentChild, h } from 'preact';

import type { Period } from '../period.ts';
import type { Finding, Panel } from '../plugin.ts';
import type { Section } from '../report.ts';
import { MARK, TONE } from './changes.ts';
import { shownOf } from './panels.ts';

/** ある長さの期間での、節の中身。lack は、その前と比べなかった訳 */
export type Told = {
  panels: readonly Panel[];
  findings: readonly Finding[];
  period: Period;
  lack: string;
};

/** 見出しに出す数字。headline が付いたものか、最初のもの */
const headlineOf = (panels: readonly Panel[]) => {
  const stats = panels.filter((panel) => panel.type === 'stat');
  return stats.find(({ headline }) => headline === true) ?? stats[0];
};

/** たたんでも数字が見えるか。見えない節は、たたむと何も分からないので開いておく */
export const foldable = ({ panels, failed }: Section): boolean =>
  !failed && headlineOf(panels) !== undefined;

/** thin は、比べていないので数えない */
const TOLD = ['bad', 'good', 'neutral'] as const;

export function headOf(
  { plugin, icon, title }: Section,
  { panels, findings, period, lack }: Told,
): ComponentChild {
  const headline = headlineOf(panels);
  const own = findings.filter((finding) => finding.plugin === plugin);
  const marks = TOLD.flatMap((tone) => {
    const count = own.filter((finding) => finding.tone === tone).length;
    return count === 0
      ? []
      : [h(Badge, { tone: TONE[tone], children: `${MARK[tone]} ${count}か所` })];
  });
  const shown = headline === undefined ? null : shownOf(headline, period);
  return h(
    Stack,
    { gap: 's' },
    h(Heading, { level: 2 }, icon === null ? null : [h(icon, null), ' '], title),
    shown === null && marks.length === 0
      ? null
      : h(
          Stack,
          { row: true, gap: 's' },
          shown === null
            ? null
            : h('span', null, `${shown.label} `, h('strong', null, shown.value)),
          shown?.change === undefined || lack !== '' ? null : h(Muted, null, shown.change),
          ...marks,
        ),
  );
}
