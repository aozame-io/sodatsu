/** 答えを、選んだ見せ方で描く。合わない組み合わせでは、間違って読めるグラフを出さずに、理由を言う。 */
import { Muted, Notice, Stack } from '@najimu/ui/preact';
import type { ComponentChildren } from 'preact';

import { type LookId, lookOf, seenOf } from '../bi/look.ts';
import { apart, arranged, canAdd, isTime, writerOf } from '../bi/shape.ts';
import { styleFrom } from '../bi/style.ts';
import { Bar, Line } from './lookCharts.tsx';
import { Dial, One } from './lookNumbers.tsx';
import type { DrawProps, LookProps } from './lookParts.ts';
import { Boxes, Points, Spread } from './lookPoints.tsx';
import { Areas, Changes, Donut, Heat, Rank, Steps } from './lookShares.tsx';
import { Grid, RawRows } from './lookTables.tsx';

type Draw = (props: DrawProps & Pick<LookProps, 'query'>) => ComponentChildren;
const DRAWN: Readonly<Record<LookId, Draw>> = {
  number: One,
  gauge: Dial,
  line: Line,
  area: (props) => <Line {...props} area />,
  bar: Bar,
  stacked: (props) => <Bar {...props} stacked />,
  share: (props) => <Bar {...props} stacked="share" />,
  rank: Rank,
  donut: Donut,
  treemap: Areas,
  funnel: Steps,
  heatmap: Heat,
  histogram: Spread,
  box: Boxes,
  waterfall: Changes,
  scatter: Points,
  table: Grid,
  rows: RawRows,
};

export function Look({ look, answer: all, query, source, style: saved, ...rest }: LookProps) {
  // 打っている途中の、言葉の無いしきい値などを抜く
  const given = styleFrom(saved);
  const { now: answer } = apart(all);
  const kind = lookOf(look);
  const why = kind.whyNot?.(seenOf(answer, query, source !== undefined, given)) ?? null;
  if (why !== null)
    return (
      <Notice tone="warning">
        この答えは「{kind.title}」では出せない。{why}
      </Notice>
    );
  const adds = canAdd(query);
  // 問い合わせで決めた並び順と上限を、描くときに変えない
  const placing = {
    order: query.order === undefined ? kind.order : undefined,
    top: query.limit === undefined ? kind.top : undefined,
  };
  // 前の期間も一緒に並べ替えて、名前と数字がずれないようにする
  const { now: shown, before } = apart(arranged(all, placing, adds));
  if (shown.groups.length === 0 && answer.by !== null) return <Muted>まだ数字が無い</Muted>;
  const left = adds || isTime(answer) ? 0 : answer.groups.length - shown.groups.length;
  const Drawn = DRAWN[look];
  const drawn = (
    <Drawn
      {...rest}
      query={query}
      before={before}
      source={source}
      answer={shown}
      style={given}
      adds={adds}
      write={writerOf(answer, given.digits)}
    />
  );
  return left === 0 ? (
    drawn
  ) : (
    <Stack gap="s">
      {drawn}
      <Muted>ほかに {left.toLocaleString('ja-JP')} 個ある</Muted>
    </Stack>
  );
}
