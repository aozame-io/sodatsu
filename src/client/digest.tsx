/** 概要: 速くなったか、何を待っていたか、ほかの数字はどうか。気になった数字は、その場で開いて中を見る。 */
import { BarList, Sparkline } from '@najimu/charts/preact';
import {
  Card,
  type Column,
  DataTable,
  Disclosure,
  Grid,
  Link,
  List,
  Muted,
  Stack,
  Stat,
} from '@najimu/ui/preact';

import type { Compared } from '../view/compare.ts';
import { long, put, stateText, titleOf } from '../view/metrics.ts';
import type { Screen } from '../view/screen.ts';
import { whereOf } from '../view/spent.ts';
import { type Summary, summaryOf } from '../view/summary.ts';
import type { Term } from '../view/term.ts';
import { useApp } from './context.ts';
import { Crossed } from './crossed.tsx';
import { Head } from './head.tsx';
import { Moved } from './moved.tsx';
import { PACE, reason, STATE, WHERE } from './paceWords.ts';
import { HalfBars, PullList, ToneBadge } from './parts.tsx';
import { hasSection, hrefOf, titleOfSection } from './sections.ts';
import { TermPicker } from './termPicker.tsx';
import { useNarrow } from './useNarrow.ts';

/** くわしい数字のある節へのリンク。出せるものが無ければ空 */
function useMore(plugins: readonly string[]) {
  const { screen, view } = useApp();
  if (!view.pages.includes('report')) return null;
  const found = plugins.filter((name) => hasSection(name) && screen.choices.shown.includes(name));
  if (found.length === 0) return null;
  return (
    <Stack row gap="l">
      {found.map((name) => (
        <Link key={name} href={hrefOf(name)}>
          {titleOfSection(name)}をくわしく
        </Link>
      ))}
    </Stack>
  );
}

/** その数字を動かした側の PR。公開向けには無い */
const pullsOf = ({ rows }: Screen, { last }: Term, { metric }: Compared) =>
  rows === null ? [] : metric.pulls(rows, last);

/** 見出しの答えの元になる、いちばん大きい数字 */
function Wait({ item }: { item: Compared }) {
  const { metric, last, prev, finding } = item;
  return (
    <Card>
      <Stack gap="l">
        <Stat
          size="l"
          label="PR を開いてからマージまで（中央値）"
          value={put(metric, last.value)}
          {...(prev.value === null ? {} : { before: put(metric, prev.value) })}
          {...(finding === null ||
          finding.tone === 'thin' ||
          last.value === null ||
          prev.value === null
            ? {}
            : {
                change: finding.tone === 'bad' ? '遅くなった' : '速くなった',
                trend: last.value > prev.value ? 'up' : 'down',
                tone: finding.tone === 'bad' ? 'danger' : 'success',
              })}
        />
        <HalfBars metric={metric} height={160} />
      </Stack>
    </Card>
  );
}

/** どこで時間がかかったか。原因までは言わない */
function Spent({ pace }: Pick<Summary, 'pace'>) {
  const { screen, term } = useApp();
  const more = useMore(['stalls', 'cycle-time']);
  const spent = screen.spent[term.key] ?? [];
  const where = whereOf(spent, pace);
  if (where === null) return null;
  const { how, top } = where;
  const tail = screen.tail[term.key] ?? null;
  return (
    <Card
      title={`ふつうの PR で${WHERE[how]}「${stateText(top.state, screen.branch)}」`}
      level={2}
      footer={more}
    >
      <Stack gap="l">
        <Muted>{STATE[top.state]}</Muted>
        <BarList
          label="ふつうの PR 1 本あたりの、かかった時間の内訳"
          items={spent.map(({ state, last, prev }) => ({
            label: stateText(state, screen.branch),
            value: last,
            // 比べられないと言った画面で、その前の数字だけを並べない
            ...(pace === 'unknown' || prev === null ? {} : { note: `その前 ${long(prev)}` }),
          }))}
          format={long}
        />
        <Muted>
          {term.name}に入った PR のうち、かかった時間が真ん中あたりの半分の、1 本あたりの平均。
        </Muted>
        {tail === null ? null : (
          <span>
            長く開いていた {tail.count}本（全体の 1 割）が、開いていた時間の合計の {tail.share}%
            を占める。その中でいちばん長いのは「{stateText(tail.state, screen.branch)}」。
          </span>
        )}
      </Stack>
    </Card>
  );
}

/** 時間がかかった PR。次に見る 1 本を、押さなくても選べるように出しておく */
function Slow({ item }: { item: Compared }) {
  const { screen, term } = useApp();
  const pulls = pullsOf(screen, term, item);
  if (pulls.length === 0) return null;
  return (
    <Card title={`${term.name}で、${item.metric.pullsTitle}`} level={2}>
      <PullList items={pulls} />
    </Card>
  );
}

/** 行を開くと出る、その数字の動きと PR */
function Detail({ item }: { item: Compared }) {
  const { screen, term } = useApp();
  const pulls = pullsOf(screen, term, item);
  const more = useMore([item.metric.plugin]);
  return (
    <Stack gap="l">
      <Muted>{item.metric.how}</Muted>
      <HalfBars metric={item.metric} />
      {pulls.length === 0 ? null : (
        <div>
          <strong>{item.metric.pullsTitle}</strong>
          <PullList items={pulls} />
        </div>
      )}
      {more}
    </Stack>
  );
}

type Row = { id: string; item: Compared };
const nameColumn = (screen: Screen): Column<Row> => ({
  id: 'name',
  title: '数字',
  cell: ({ item }) => titleOf(item.metric, screen.branch),
});
const toneOf = ({ finding }: Compared) =>
  finding === null ? (
    <Muted>
      大きな
      <wbr />
      変化なし
    </Muted>
  ) : (
    <ToneBadge tone={finding.tone} />
  );

/** スマホの幅では、値と印を 1 列にまとめる。動きは、行を開くと見られる */
const narrowColumnsOf = (screen: Screen, term: Term): Column<Row>[] => [
  nameColumn(screen),
  {
    id: 'moved',
    title: `その前 → ${term.short}`,
    end: true,
    cell: ({ item }) => <Moved item={item}>{toneOf(item)}</Moved>,
  },
];
const columnsOf = (screen: Screen, term: Term): Column<Row>[] => [
  nameColumn(screen),
  {
    id: 'tone',
    title: '変化',
    nowrap: true,
    cell: ({ item }) => toneOf(item),
  },
  {
    id: 'last',
    title: term.short,
    end: true,
    nowrap: true,
    cell: ({ item }) => <strong>{put(item.metric, item.last.value)}</strong>,
  },
  {
    id: 'prev',
    title: 'その前',
    end: true,
    nowrap: true,
    cell: ({ item }) => put(item.metric, item.prev.value),
  },
  {
    id: 'trend',
    title: '動き',
    cell: ({ item: { metric } }) => (
      <Sparkline
        label={`${titleOf(metric, screen.branch)}の動き`}
        values={(screen.numbers[term.key]?.[metric.id].bars ?? []).map(({ value }) => value)}
      />
    ),
  },
];

const detailOf = ({ item }: Row) => <Detail item={item} />;

function Rest({ items }: { items: readonly Compared[] }) {
  const { screen, term } = useApp();
  return (
    <Card title="ほかの数字" level={2}>
      <DataTable
        label="ほかの数字"
        rows={items.map((item) => ({ id: item.metric.id, item }))}
        columns={useNarrow() ? narrowColumnsOf(screen, term) : columnsOf(screen, term)}
        details={detailOf}
        detailsLabel={({ item }) => `${titleOf(item.metric, screen.branch)}をくわしく`}
      />
    </Card>
  );
}

export function Digest() {
  const { screen, view, term } = useApp();
  const summary = summaryOf(screen, view, term);
  const { pace, wait, rest, others } = summary;
  return (
    <Stack gap="xl">
      <Head title={PACE[pace]} lead={reason(summary, screen, view, term)}>
        <TermPicker />
      </Head>
      <Crossed />
      <Grid column="l">
        <Wait item={wait} />
        <Spent pace={pace} />
      </Grid>
      <Slow item={wait} />
      <Rest items={rest} />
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
      {screen.notes === 0 || !view.pages.includes('report') ? null : (
        <Link href="#report">読むときの注意が {screen.notes} つある</Link>
      )}
    </Stack>
  );
}
