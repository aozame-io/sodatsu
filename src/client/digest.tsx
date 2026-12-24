/** めくる: 変わったことを 1 枚に 1 つ。上から読まなくても、大きい順に分かる。 */
import { Carousel, Link, Stack } from '@soroe/ui/preact';

import { type Compared, compareAll, show, spanName, spans, titleOf } from '../view/metrics.ts';
import { HalfBars, PullList, ToneBadge, useApp } from './parts.tsx';

function headline({ metric, last, prev }: Compared, branch: string): string {
  const title = titleOf(metric, branch);
  if (last.value === null || prev.value === null) return title;
  const up = last.value > prev.value;
  if (metric.kind === 'percent')
    return `${title}が、${show(Math.abs(last.value - prev.value))}ポイント${up ? '増えた' : '減った'}`;
  const times = up ? last.value / prev.value : prev.value / last.value;
  return up ? `${title}が、${show(times)}倍になった` : `${title}が、${show(times)}分の1になった`;
}

function Change({ item }: { item: Compared }) {
  const { screen, view } = useApp();
  const { metric, last, prev, finding } = item;
  const pulls =
    screen.rows === null ? [] : metric.pulls(screen.rows, spans(screen.now, view.hours).last);
  return (
    <article class="slide">
      <Stack gap="m">
        <div>{finding === null ? null : <ToneBadge tone={finding.tone} />}</div>
        <h2>{headline(item, screen.branch)}</h2>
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
  const { screen, view } = useApp();
  const all = compareAll(screen, view.hours, view.limits);
  const span = spanName(view.hours);
  // 画面に無い「変わった所」は、レポートと同じ長さで比べているときだけ出せる
  const others = view.hours === screen.choices.hours ? screen.findings : [];
  const moved = all.filter(({ finding }) => finding !== null && finding.tone !== 'thin');
  const still = all.filter((item) => !moved.includes(item));
  const bad = moved.filter(({ finding }) => finding?.tone === 'bad').length;
  const good = moved.filter(({ finding }) => finding?.tone === 'good').length;
  const title =
    moved.length === 0
      ? `直近${span}、大きく変わった数字は無い`
      : `直近${span}で、悪くなった数字が${bad}つ、良くなった数字が${good}つ`;
  const line = ({ metric, last, prev, finding }: Compared) => (
    <li key={metric.id}>
      {finding === null ? <span class="muted">同じくらい</span> : <ToneBadge tone={finding.tone} />}
      <span>{titleOf(metric, screen.branch)}</span>
      <span class="digits">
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
      {screen.notes === 0 || !view.pages.includes('report') ? null : (
        <p>
          <Link href="#report">読むときの注意が {screen.notes} つある</Link>
        </p>
      )}
      {moved.length === 0 ? null : <p class="muted">横にめくると、変化の大きい順に 1 つずつ見られる。</p>}
    </article>,
    ...moved.map((item) => <Change key={item.metric.id} item={item} />),
    ...(others.length === 0
      ? []
      : [
          <article class="slide" key="others">
            <h2>ほかに変わったこと</h2>
            <ul class="changes">
              {others.map(({ tone, text }) => (
                <li key={text}>
                  <ToneBadge tone={tone} /> {text}
                </li>
              ))}
            </ul>
          </article>,
        ]),
  ];
  return <Carousel key={view.hours} label="変わったこと" slides={slides} />;
}
