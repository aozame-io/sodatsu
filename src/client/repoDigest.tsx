/** まとめのページの概要: どのリポジトリが遅くなったかを、1 つの表で比べる。 */
import { Sparkline } from '@najimu/charts/preact';
import { Badge, Card, type Column, DataTable, Link, Muted, Stack } from '@najimu/ui/preact';

import { lackOf } from '../period.ts';
import type { Compared } from '../view/compare.ts';
import { put, stateText, titleOf } from '../view/metrics.ts';
import type { Screen } from '../view/screen.ts';
import { shareOf, whereOf } from '../view/spent.ts';
import { type Pace, type Summary, summaryOf } from '../view/summary.ts';
import type { Term } from '../view/term.ts';
import { type Links, useApp, useRepoName } from './context.ts';
import { Crossed } from './crossed.tsx';
import { Head } from './head.tsx';
import { Moved } from './moved.tsx';
import { PACE } from './paceWords.ts';
import { TermPicker } from './termPicker.tsx';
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
const trendOf = ({ name, member }: Row, term: Term) => (
  <Sparkline
    label={`${name}のマージまでの時間の動き`}
    values={(member.numbers[term.key]?.wait.bars ?? []).map(({ value }) => value)}
  />
);
/** 選んだ期間に、いちばん時間がかかった所 */
function spentOf({ member }: Row, term: Term): string {
  const spent = member.spent[term.key] ?? [];
  const top = whereOf(spent, 'same')?.top;
  return top === undefined
    ? '—'
    : `${stateText(top.state, member.branch)} ${Math.round(shareOf(spent, top))}%`;
}
const badOf = ({ bad }: Row): string => (bad.length === 0 ? '—' : bad.join('、'));
const SPENT = 'ふつうの PR で長かった所';
const BAD = 'ほかに悪くなった数字';

/** スマホの幅では、値と印を 1 列にまとめる。残りの列は、行を開くと見られる */
const narrowColumnsOf = (links: Links, term: Term): Column<Row>[] => [
  nameColumn(links),
  {
    id: 'moved',
    title: `その前 → ${term.short}`,
    end: true,
    cell: (row) => <Moved item={row.summary.wait}>{paceOf(row)}</Moved>,
  },
];
const narrowDetailOf = (row: Row, term: Term) => (
  <Stack gap="m">
    {trendOf(row, term)}
    <div>
      <Muted>{SPENT}</Muted>
      <div>{spentOf(row, term)}</div>
    </div>
    <div>
      <Muted>{BAD}</Muted>
      <div>{badOf(row)}</div>
    </div>
  </Stack>
);

const columnsOf = (links: Links, term: Term): Column<Row>[] => [
  nameColumn(links),
  { id: 'pace', title: '変化', nowrap: true, cell: paceOf },
  {
    id: 'last',
    title: term.short,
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
  { id: 'trend', title: '動き', cell: (row) => trendOf(row, term) },
  { id: 'spent', title: SPENT, cell: (row) => spentOf(row, term) },
  { id: 'bad', title: BAD, cell: badOf },
];

/** 遅くなったリポジトリから並べ、くわしくはそのページで見る */
export function RepoDigest() {
  const { screen, view, term, links } = useApp();
  const nameOf = useRepoName();
  const narrow = useNarrow();
  const all = screen.members
    .map((member) => {
      const summary = summaryOf(member, view, term);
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
  return (
    <Stack gap="xl">
      <Head
        title={overall(all)}
        lead={
          lackOf(term.prev, screen.first, screen.tz, term.before) ||
          `${term.name}と、${term.before}で、PR を開いてからマージまでを比べた。`
        }
      >
        <TermPicker />
      </Head>
      <Crossed />
      <Card title="リポジトリごとの、マージまでの時間" level={2}>
        <DataTable
          label="リポジトリごとの、マージまでの時間"
          rows={all}
          columns={narrow ? narrowColumnsOf(links, term) : columnsOf(links, term)}
          details={narrow ? (row) => narrowDetailOf(row, term) : undefined}
          detailsLabel={({ name }) => `${name}をくわしく`}
        />
      </Card>
    </Stack>
  );
}
