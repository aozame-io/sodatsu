/** 軸の無い見せ方。ランキング、円、面積、じょうご、色の濃さの表。 */
import { BarList, DonutChart, Funnel, Heatmap, Treemap, Waterfall } from '@najimu/charts/preact';
import { Badge, Button, Muted } from '@najimu/ui/preact';

import { changesOf, fewSeries, REST, rowsAt } from '../bi/shape.ts';
import { levelOf } from '../bi/style.ts';
import { numbers, sum } from '../math.ts';
import { type DrawProps, GREY, TONE_COLOR } from './lookParts.ts';

/** 1 本の並びの、名前と数字。数字の無いものは、割合にも入らない */
const itemsOf = ({ answer }: DrawProps) =>
  answer.groups.map(({ label, value }, at) => ({
    at,
    label,
    value: answer.series[0]?.values[at] ?? null,
    ...(label === REST && value === null ? { color: GREY } : {}),
  }));

export function Rank(props: DrawProps) {
  const { answer, title, write, style, onOpen } = props;
  return (
    <BarList
      label={title}
      format={write}
      {...(style.max === undefined ? {} : { max: style.max })}
      items={itemsOf(props).map(({ at, label, ...item }) => {
        const level = levelOf(style.levels, item.value);
        return {
          ...item,
          label:
            onOpen === undefined ? (
              label
            ) : (
              <Button emphasis="quiet" size="s" onClick={() => onOpen(rowsAt(answer, at))}>
                {label}
              </Button>
            ),
          ...(level === null
            ? {}
            : {
                color: TONE_COLOR[level.tone],
                note: <Badge tone={level.tone}>{level.label}</Badge>,
              }),
        };
      })}
    />
  );
}

export function Donut(props: DrawProps) {
  const { answer, title, write, onOpen } = props;
  const items = itemsOf(props).map(({ value, ...item }) => ({ ...item, value: value ?? 0 }));
  return (
    <DonutChart
      label={title}
      totalLabel="合計"
      format={write}
      items={items}
      {...(onOpen === undefined
        ? {}
        : {
            onOpen: (item) => {
              const found = items.find(({ label }) => label === item.label);
              if (found !== undefined) onOpen(rowsAt(answer, found.at));
            },
          })}
    />
  );
}

export function Steps(props: DrawProps) {
  return (
    <Funnel
      label={props.title}
      format={props.write}
      items={itemsOf(props).map(({ label, value }) => ({ label, value: value ?? 0 }))}
    />
  );
}

export function Areas(given: DrawProps) {
  const answer = fewSeries(given.answer, given.adds);
  const { title, write } = given;
  return (
    <Treemap
      label={title}
      format={write}
      items={answer.series.flatMap((one) =>
        answer.groups.map(({ label }, i) => ({
          label: answer.series.length === 1 ? label : `${one.label} ${label}`,
          value: one.values[i] ?? 0,
          ...(answer.series.length === 1 ? {} : { group: one.label }),
        })),
      )}
    />
  );
}

export function Heat({ answer, title, write, style }: DrawProps) {
  return (
    <Heatmap
      label={title}
      format={write}
      rowLabel="分け方"
      columns={answer.groups.map(({ label }) => label)}
      rows={answer.series.map(({ label, values }) => ({ label, values }))}
      {...(style.min === undefined ? {} : { min: style.min })}
      {...(style.max === undefined ? {} : { max: style.max })}
    />
  );
}

export function Changes({ answer, before, title, write }: DrawProps) {
  const [now] = answer.series;
  const [last] = before?.series ?? [];
  if (now === undefined || last === undefined)
    return <Muted>その前の期間のデータが無いので、増減を出せない</Muted>;
  return (
    <Waterfall
      label={title}
      start={{ label: 'その前の期間', value: sum(numbers(last.values)) }}
      changes={changesOf(answer.groups, now.values, last.values)}
      end="この期間"
      format={write}
    />
  );
}
