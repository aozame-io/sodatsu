/** まとめのページの概要: どのリポジトリが遅くなったかを、1 つの表で比べる。 */
import { Sparkline } from '@najimu/charts/preact';
import { Badge, Card, type Column, DataTable, Link, Muted, Stack } from '@najimu/ui/preact';

import type { Compared } from '../view/compare.ts';
import { put, show, spanName, titleOf } from '../view/metrics.ts';
import type { Screen } from '../view/screen.ts';
import { type Pace, type Summary, summaryOf } from '../view/summary.ts';
import type { View } from '../view/view.ts';
import { type Links, useApp, useRepoName } from './context.ts';
import { Head } from './head.tsx';
import { Moved } from './moved.tsx';
import { PACE } from './paceWords.ts';
import { SpanPicker } from './parts.tsx';
import { useNarrow } from './useNarrow.ts';

const PACE_BADGE: Record<Pace, { tone: 'danger' | 'success' | 'neutral'; text: string }> = {
  slower: { tone: 'danger', text: '遅くなった' },
  faster: { tone: 'success', text: '速くなった' },
  same: { tone: 'neutral', text: '大きな変化なし' },
  unknown: { tone: 'neutral', text: '比べられない' },
};
const ORDER: readonly Pace[] = ['slower', 'faster', 'same', 'unknown'];
/** 名前を並べるのは 3 つまで。それより多ければ数で言う */
const namesOf = (names: readonly string[]): string =>
  names.length > 3 ? `${names.length} つのリポジトリ` : names.join('、');

function overall(all: readonly { name: string; summary: Summary }[]): string {
  const of = (pace: Pace): string[] =>
    all.filter(({ summary }) => summary.pace === pace).map(({ name }) => name);
  const [slower, faster] = [of('slower'), of('faster')];
  if (slower.length > 0)
    return `${namesOf(slower)} で、マージまでが遅くなった${faster.length === 0 ? '' : `。${namesOf(faster)} は速くなった`}`;
  if (faster.length > 0) return `${namesOf(faster)} で、マージまでが速くなった`;
  return of('unknown').length === all.length ? PACE.unknown : PACE.same;
}

const isBad = ({ finding }: Compared): boolean => finding?.tone === 'bad';

type Row = {
  id: string;
  name: string;
  member: Screen;
  summary: Summary;
  /** ほかに悪くなった数字の名前 */
  bad: string[];
};
const nameColumn = (links: Links): Column<Row> => ({
  id: 'name',
  title: 'リポジトリ',
  cell: ({ id, name }) => (
    <Link href={links.repos.find((one) => one.name === id)?.href ?? ''}>{name}</Link>
  ),
});
const paceOf = ({ summary: { pace } }: Row) => (
  <Badge tone={PACE_BADGE[pace].tone}>{PACE_BADGE[pace].text}</Badge>
);
const trendOf = ({ name, member }: Row, view: View) => (
  <Sparkline
    label={`${name}のマージ待ちの動き`}
    values={(member.numbers[view.hours]?.wait.bars ?? []).map(({ value }) => value)}
  />
);
const spentOf = ({ member: { spent } }: Row): string =>
  spent[0] === undefined ? '—' : `${spent[0].state} ${show(spent[0].share)}%`;
const badOf = ({ bad }: Row): string => (bad.length === 0 ? '—' : bad.join('、'));
const SPENT = 'いちばん長い待ち（全期間）';
const BAD = 'ほかに悪くなった数字';

/** スマホの幅では、値と印を 1 列にまとめる。残りの列は、行を開くと見られる */
const narrowColumnsOf = (links: Links): Column<Row>[] => [
  nameColumn(links),
  {
    id: 'moved',
    title: 'その前 → 直近',
    end: true,
    cell: (row) => <Moved item={row.summary.wait}>{paceOf(row)}</Moved>,
  },
];
const narrowDetailOf = (row: Row, view: View) => (
  <Stack gap="m">
    {trendOf(row, view)}
    <div>
      <Muted>{SPENT}</Muted>
      <div>{spentOf(row)}</div>
    </div>
    <div>
      <Muted>{BAD}</Muted>
      <div>{badOf(row)}</div>
    </div>
  </Stack>
);

const columnsOf = (links: Links, view: View): Column<Row>[] => [
  nameColumn(links),
  { id: 'pace', title: '変化', nowrap: true, cell: paceOf },
  {
    id: 'last',
    title: '直近',
    end: true,
    nowrap: true,
    cell: ({ summary: { wait } }) => <strong>{put(wait.metric, wait.last.value)}</strong>,
  },
  {
    id: 'prev',
    title: 'その前',
    end: true,
    nowrap: true,
    cell: ({ summary: { wait } }) => put(wait.metric, wait.prev.value),
  },
  { id: 'trend', title: '動き', cell: (row) => trendOf(row, view) },
  { id: 'spent', title: SPENT, cell: spentOf },
  { id: 'bad', title: BAD, cell: badOf },
];

/** 遅くなったリポジトリから並べ、くわしくはそのページで見る */
export function RepoDigest() {
  const { screen, view, links } = useApp();
  const nameOf = useRepoName();
  const narrow = useNarrow();
  const all = screen.members
    .map((member) => {
      const summary = summaryOf(member, view);
      return {
        id: member.repo,
        name: nameOf(member.repo),
        member,
        summary,
        bad: summary.rest.filter(isBad).map(({ metric }) => titleOf(metric, member.branch)),
      };
    })
    .toSorted(
      (a, b) =>
        ORDER.indexOf(a.summary.pace) - ORDER.indexOf(b.summary.pace) ||
        b.bad.length - a.bad.length,
    );
  const span = spanName(view.hours);
  return (
    <Stack gap="xl">
      <Head
        title={overall(all)}
        lead={`直近${span}と、その前の${span}で、PR を開いてからマージまでを比べた。`}
      >
        <SpanPicker />
      </Head>
      <Card title="リポジトリごとのマージ待ち" level={2}>
        <DataTable
          label="リポジトリごとのマージ待ち"
          rows={all}
          columns={narrow ? narrowColumnsOf(links) : columnsOf(links, view)}
          details={narrow ? (row) => narrowDetailOf(row, view) : undefined}
          detailsLabel={({ name }) => `${name}をくわしく`}
        />
      </Card>
    </Stack>
  );
}
