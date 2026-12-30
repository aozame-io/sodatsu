/** PR の散布図。横が大きさ、縦がマージまでの時間。 */
import { ScatterChart } from '@najimu/charts/preact';

import { lengthText } from '../units.ts';
import { show } from '../view/metrics.ts';
import type { PullRow } from '../view/rows.ts';
import { useApp } from './context.ts';

const REST = {
  key: 'rest',
  label: '選んでいない PR',
  color: 'var(--najimu-base-gray-400)',
  shape: 'dot',
} as const;
const CHOSEN = [
  { key: 'pass', label: '一発で通った', color: 'var(--najimu-accent)', shape: 'dot' },
  { key: 'fell', label: 'CI が落ちた', color: 'var(--najimu-danger)', shape: 'ring' },
] as const;

export function Scatter({
  pulls,
  chosen,
}: {
  pulls: readonly PullRow[];
  chosen: ReadonlySet<PullRow>;
}) {
  const { openPull } = useApp();
  const kindOf = (pr: PullRow): string => {
    if (!chosen.has(pr)) return 'rest';
    return pr.firstPass === false ? 'fell' : 'pass';
  };
  return (
    <ScatterChart
      label="PR の行数と、マージまでの時間"
      data={pulls.map((pr) => ({
        id: String(pr.id),
        title: pr.title,
        lines: pr.lines,
        // 目盛りが 1 時間、10 時間と切りよく並ぶように、時間で渡す。1 分より短いものは 1 分の所に置く
        hours: Math.max(1, pr.wait) / 60,
        kind: kindOf(pr),
      }))}
      name="title"
      nameLabel="PR"
      x={{ key: 'lines', label: '変えた行数', log: true, format: show }}
      y={{
        key: 'hours',
        label: 'マージまでの時間',
        log: true,
        format: (hours) => lengthText(hours * 60),
      }}
      group="kind"
      groupLabel="結果"
      series={chosen.size === pulls.length ? CHOSEN : [REST, ...CHOSEN]}
      onOpen={(id) => {
        const pr = pulls.find((one) => String(one.id) === id);
        if (pr !== undefined) openPull(pr);
      }}
      height={260}
    />
  );
}
