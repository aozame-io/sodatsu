/** 概要: 速くなったか、どこで時間を使っているか、ほかに何が悪くなったか。気になった数字は、その場で開いて中を見る。 */
import { BarList } from '@najimu/charts/preact';
import {
  Accordion,
  Card,
  Disclosure,
  Heading,
  Link,
  List,
  Muted,
  Stack,
  Stat,
} from '@najimu/ui/preact';

import type { Compared } from '../view/compare.ts';
import { show, spans, titleOf } from '../view/metrics.ts';
import type { Screen } from '../view/screen.ts';
import { summaryOf } from '../view/summary.ts';
import type { View } from '../view/view.ts';
import { Line, Lines } from './compared.tsx';
import { useApp } from './context.ts';
import { PACE, put, reason } from './paceWords.ts';
import { HalfBars, PullList, SpanPicker, ToneBadge } from './parts.tsx';
import { hasSection, hrefOf, titleOfSection } from './sections.ts';

/** くわしい数字のある節へのリンク */
function More({ plugins }: { plugins: readonly string[] }) {
  const { screen, view } = useApp();
  const found = plugins.filter((name) => hasSection(name) && screen.choices.shown.includes(name));
  if (found.length === 0 || !view.pages.includes('report')) return null;
  return (
    <Stack row gap="l">
      <Muted>くわしい数字</Muted>
      {found.map((name) => (
        <Link key={name} href={hrefOf(name)}>
          {titleOfSection(name)}
        </Link>
      ))}
    </Stack>
  );
}

/** その数字を動かした側の PR。公開向けには無い */
const pullsOf = ({ rows, now }: Screen, { hours }: View, { metric }: Compared) =>
  rows === null ? [] : metric.pulls(rows, spans(now, hours).last);

/** 速さの数字 1 つと、その動き */
function Speed({ item }: { item: Compared }) {
  const { screen, view } = useApp();
  const { metric, last, prev, finding } = item;
  const pulls = pullsOf(screen, view, item);
  return (
    <Card>
      <Stack gap="l">
        <Stat
          label={titleOf(metric, screen.branch)}
          value={put(item, last.value)}
          change={prev.value === null ? 'その前は数字が無い' : `その前は ${put(item, prev.value)}`}
          {...(last.value === null || prev.value === null || last.value === prev.value
            ? {}
            : { trend: last.value > prev.value ? 'up' : 'down' })}
          tone={
            finding?.tone === 'bad' ? 'danger' : finding?.tone === 'good' ? 'success' : 'neutral'
          }
          hint={metric.how}
        />
        <HalfBars metric={metric} />
        {pulls.length === 0 ? null : (
          <Disclosure title={metric.pullsTitle}>
            <PullList items={pulls} />
          </Disclosure>
        )}
        <More plugins={[metric.plugin]} />
      </Stack>
    </Card>
  );
}

/** 開いていた PR が、何を待っていたか。原因までは言わない */
function Spent() {
  const { spent } = useApp().screen;
  const [top] = spent;
  if (top === undefined) return null;
  return (
    <Card title="マージまでに、何を待っていたか" level={2}>
      <Stack gap="l">
        <div>
          いちばん長いのは「{top.state}」で、PR が開いていた時間の {show(top.share)}%。
        </div>
        <BarList
          label="PR が開いていた時間の内訳"
          items={spent.map(({ state, share }) => ({ label: state, value: share }))}
          max={100}
          format={(value) => `${show(value)}%`}
        />
        <Muted>入った PR の全期間の合計。上で選んだ長さは効かない。</Muted>
        <More plugins={['stalls', 'cycle-time']} />
      </Stack>
    </Card>
  );
}

/** 速さのほかに動いた数字。開くと、動きと PR が出る */
function Moved({ items }: { items: readonly Compared[] }) {
  const { screen, view } = useApp();
  return (
    <Card title="ほかに変わった数字" level={2}>
      {items.length === 0 ? (
        <Muted>変わったと言えるほど動いた数字は無い。</Muted>
      ) : (
        <Accordion>
          {items.map((item) => {
            const pulls = pullsOf(screen, view, item);
            return (
              <Disclosure key={item.metric.id} title={<Line item={item} branch={screen.branch} />}>
                <Stack gap="l">
                  <Muted>{item.metric.how}</Muted>
                  <HalfBars metric={item.metric} />
                  {pulls.length === 0 ? null : (
                    <div>
                      <strong>{item.metric.pullsTitle}</strong>
                      <PullList items={pulls} />
                    </div>
                  )}
                  <More plugins={[item.metric.plugin]} />
                </Stack>
              </Disclosure>
            );
          })}
        </Accordion>
      )}
    </Card>
  );
}

export function Digest() {
  const { screen, view } = useApp();
  const summary = summaryOf(screen, view);
  const { pace, speed, moved, still, others } = summary;
  return (
    <Stack gap="xl">
      <Stack gap="s">
        <Heading level={1}>{PACE[pace]}</Heading>
        <Muted>{reason(summary, view)}</Muted>
      </Stack>
      <SpanPicker />
      <div class="speeds">
        {speed.map((item) => (
          <Speed key={item.metric.id} item={item} />
        ))}
      </div>
      <Spent />
      <Moved key={view.hours} items={moved} />
      <Accordion>
        {still.length === 0 ? null : (
          <Disclosure title={`変わったとは言えない数字（${still.length}）`}>
            <Lines label="変わったとは言えない数字" items={still} branch={screen.branch} />
          </Disclosure>
        )}
        {others.length === 0 ? null : (
          <Disclosure title={`指標ごとの気づき（${others.length}）`}>
            <List
              label="指標ごとの気づき"
              items={others.map((finding, i) => ({ id: String(i), finding }))}
            >
              {({ finding }) => (
                <span>
                  <ToneBadge tone={finding.tone} /> {finding.text}{' '}
                  {finding.plugin !== undefined &&
                  hasSection(finding.plugin) &&
                  view.pages.includes('report') ? (
                    <Link href={hrefOf(finding.plugin)}>{titleOfSection(finding.plugin)}</Link>
                  ) : null}
                </span>
              )}
            </List>
          </Disclosure>
        )}
      </Accordion>
      {screen.notes === 0 || !view.pages.includes('report') ? null : (
        <Link href="#report">読むときの注意が {screen.notes} つある</Link>
      )}
    </Stack>
  );
}
