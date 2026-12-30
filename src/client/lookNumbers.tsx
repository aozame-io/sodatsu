/** 1 つの数字の見せ方。数字と、メーター。 */
import { Gauge, Sparkline } from '@najimu/charts/preact';
import { Badge, Muted, Stack, Stat } from '@najimu/ui/preact';

import { gaugeMax } from '../bi/look.ts';
import { headline, isTime } from '../bi/shape.ts';
import { levelOf } from '../bi/style.ts';
import type { DrawProps } from './lookParts.ts';

function Many() {
  return (
    <Muted>この数字は足せないので、1 つにまとめられない。分け方を外すか、棒や表で見る。</Muted>
  );
}

/** その前との差。割合の数字どうしの差は、% と書くと「何倍」と読めるので、ポイントと書く */
function changeText(now: number, last: number, unit: string, write: DrawProps['write']): string {
  const gap = now - last;
  if (gap === 0) return `その前と同じ ${write(last)}`;
  const more = gap > 0 ? '増えた' : '減った';
  const size =
    unit === '%'
      ? `${Math.round(Math.abs(gap) * 10) / 10}ポイント`
      : last === 0
        ? write(Math.abs(gap))
        : `${Math.round(Math.abs(gap / last) * 100)}%`;
  return `その前の ${write(last)} から ${size}${more}`;
}

export function One({ answer, before, title, write, style, adds }: DrawProps) {
  const { value, from } = headline(answer, adds);
  if (from === 'many') return <Many />;
  const last = before === undefined ? null : headline(before, adds).value;
  const { goal, better } = style;
  const level = levelOf(style.levels, value);
  const gap = value === null || last === null ? 0 : value - last;
  const met =
    goal === undefined || value === null ? null : better === 'down' ? value <= goal : value >= goal;
  const label =
    from === 'last'
      ? (answer.groups[answer.series[0]?.values.findLastIndex((one) => one !== null) ?? -1]
          ?.label ?? '')
      : from === 'sum'
        ? '合計'
        : (answer.by?.title ?? '全体');
  const [line] = answer.series;
  return (
    <Stack gap="m">
      <Stat
        label={label}
        value={
          <>
            {value === null ? '―' : write(value)}{' '}
            {level === null ? null : <Badge tone={level.tone}>{level.label}</Badge>}
          </>
        }
        {...(before === undefined || value === null
          ? {}
          : {
              change:
                last === null ? 'その前は数字が無い' : changeText(value, last, answer.unit, write),
            })}
        {...(gap === 0 ? {} : { trend: gap > 0 ? 'up' : 'down' })}
        tone={
          gap === 0 || better === undefined
            ? 'neutral'
            : gap > 0 === (better === 'up')
              ? 'success'
              : 'danger'
        }
        {...(goal === undefined || met === null
          ? {}
          : {
              hint: `目標 ${write(goal)}${met ? 'に届いている' : better === 'down' ? 'を越えている' : 'に届いていない'}`,
            })}
      />
      {isTime(answer) &&
      answer.series.length === 1 &&
      line !== undefined &&
      line.values.length > 2 ? (
        <Sparkline area className="wide" label={`${title}の動き`} values={line.values} />
      ) : null}
    </Stack>
  );
}

export function Dial({ answer, title, write, style, adds }: DrawProps) {
  const { value, from } = headline(answer, adds);
  const max = gaugeMax(answer, style);
  if (from === 'many') return <Many />;
  if (max === null) return null;
  return (
    <Stack gap="s">
      <Gauge
        label={title}
        value={value}
        min={style.min ?? 0}
        // 目標を越えた数字も、メーターの中に入れる
        max={style.max ?? Math.max(max, value ?? 0)}
        format={write}
        {...(style.levels === undefined ? {} : { levels: style.levels })}
      />
      {style.goal === undefined ? null : <Muted>目標 {write(style.goal)}</Muted>}
    </Stack>
  );
}
