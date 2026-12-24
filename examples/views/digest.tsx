/** めくる: 変わったことを 1 枚に 1 つ。上から読まなくても、大きい順に分かる。 */
import { Carousel, Stack } from '@soroe/ui/preact';

import { type Compared, compareAll, show, spans } from './metrics.ts';
import { HalfBars, PullList, ToneBadge, useApp } from './parts.tsx';

function headline({ metric, last, prev }: Compared): string {
  if (last.value === null || prev.value === null) return metric.title;
  const up = last.value > prev.value;
  if (metric.kind === 'percent')
    return `${metric.title}が、${show(Math.abs(last.value - prev.value))}ポイント${up ? '増えた' : '減った'}`;
  const times = up ? last.value / prev.value : prev.value / last.value;
  return up ? `${metric.title}が、${show(times)}倍になった` : `${metric.title}が、${show(times)}分の1になった`;
}

function Change({ item }: { item: Compared }) {
  const { rows, view } = useApp();
  const { metric, last, prev, finding } = item;
  const pulls = metric.pulls(rows, spans(rows, view.hours).last);
  return (
    <article class="slide">
      <Stack gap="m">
        <div>{finding === null ? null : <ToneBadge tone={finding.tone} />}</div>
        <h2>{headline(item)}</h2>
      </Stack>
      <div class="versus">
        <s>
          {show(prev.value ?? 0)}
          {metric.unit} →
        </s>
        <b>
          {show(last.value ?? 0)}
          {metric.unit}
        </b>
      </div>
      <HalfBars metric={metric} />
      {pulls.length === 0 ? null : (
        <div>
          <strong>{metric.pullsTitle}</strong>
          <PullList items={pulls} />
        </div>
      )}
      <p class="muted">
        {metric.how}。直近 {show(last.count)}
        {metric.counter}、その前 {show(prev.count)}
        {metric.counter}
      </p>
    </article>
  );
}

export function Digest() {
  const { rows, view } = useApp();
  const all = compareAll(rows, view.hours, view.limits);
  const moved = all.filter(({ finding }) => finding !== null && finding.tone !== 'thin');
  const still = all.filter((item) => !moved.includes(item));
  const bad = moved.filter(({ finding }) => finding?.tone === 'bad').length;
  const good = moved.filter(({ finding }) => finding?.tone === 'good').length;
  const title =
    moved.length === 0
      ? `直近${view.hours}時間、大きく変わった数字は無い`
      : `直近${view.hours}時間で、悪くなった数字が${bad}つ、良くなった数字が${good}つ`;
  const line = ({ metric, last, prev, finding }: Compared) => (
    <li key={metric.id}>
      {finding === null ? <span class="muted">同じくらい</span> : <ToneBadge tone={finding.tone} />}
      <span>{metric.title}</span>
      <span class="num">
        {prev.value === null ? '—' : show(prev.value)} → {last.value === null ? '—' : show(last.value)}
        {metric.unit}
      </span>
    </li>
  );
  const slides = [
    <article class="slide" key="top">
      <h2>{title}</h2>
      <ul class="jump">{moved.map(line)}</ul>
      {still.length === 0 ? null : (
        <div>
          <strong>そのほか</strong>
          <ul class="jump">{still.map(line)}</ul>
        </div>
      )}
      {moved.length === 0 ? null : <p class="muted">横にめくると、変化の大きい順に 1 つずつ見られる。</p>}
    </article>,
    ...moved.map((item) => <Change key={item.metric.id} item={item} />),
  ];
  return <Carousel key={view.hours} label="変わったこと" slides={slides} />;
}
