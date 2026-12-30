/** PR を時間の順に: 1 日（短い期間では 1 時間、長い期間では 1 週間）を 1 行にして、入った PR と、既定ブランチの CI が落ちていた時間と、リリースを重ねる。 */
import {
  type EventKind,
  type EventSpan,
  EventTimeline,
  type TimelineEvent,
} from '@najimu/dashboard/preact';
import { Card, Grid, Link, Muted, Stack, Stat } from '@najimu/ui/preact';

import { HOUR, stamp } from '../time.ts';
import { date, fell, long } from '../view/metrics.ts';
import { useApp, useRepoName, useRows } from './context.ts';
import { redIn, redMinutes, rowsDuring, unitOf } from './hours.ts';
import { PullLink, RepoFilter } from './parts.tsx';

const SIZE = { 小: 's', 中: 'm', 大: 'l' } as const;
/** 色だけでなく形でも分ける。落ちたものは輪 */
const PASS = { key: 'pass', label: '一発で通った PR', tone: 'accent' } as const;
const FELL = { key: 'fell', label: 'CI が落ちた PR', tone: 'danger', shape: 'ring' } as const;
const DIRECT = { key: 'direct', label: 'PR を使わずに入れた変更', tone: 'warning' } as const;
const BROKE = {
  key: 'broke',
  label: 'PR を使わずに入れて、CI が落ちた変更',
  tone: 'warning',
  shape: 'ring',
} as const;
const RELEASE = { key: 'release', label: 'リリース', tone: 'success' } as const;
const KINDS: readonly EventKind[] = [PASS, FELL, DIRECT, BROKE, RELEASE];

export function TimelineView() {
  return (
    <RepoFilter>
      <Hours />
    </RepoFilter>
  );
}

function Hours() {
  const { screen, term } = useApp();
  const rows = useRows();
  const [begin, end] = term.last;
  const { pulls, direct, releases } = rowsDuring(rows, term.last);
  // 選んだ期間が、データの始まりより前から始まることもある
  const from = Math.max(begin, rows.first);
  const nameOf = useRepoName();
  const { tz } = rows;
  /** その土地の時計の時刻 */
  const wall = (at: number): string => stamp(at, tz).slice(0, 19);
  /** まとめのページでは、頭にリポジトリの名前を付ける */
  const said = (repo: string, ...texts: string[]): string =>
    [nameOf(repo), ...texts].filter(Boolean).join('・');
  const branchOf = (repo: string): string =>
    screen.members.find((one) => one.repo === repo)?.branch ?? rows.branch;
  const events: TimelineEvent[] = [
    ...pulls.map((pull) => ({
      id: `pull-${pull.id}`,
      at: wall(pull.merged),
      kind: (pull.firstPass === false ? FELL : PASS).key,
      size: SIZE[pull.weight],
      title: <PullLink pull={pull} />,
      detail: said(pull.repo, `大きさは${pull.weight}`, fell(pull, branchOf(pull.repo))),
    })),
    ...direct.map(({ repo, sha, title, at, broke }) => ({
      id: `direct-${sha}`,
      at: wall(at),
      kind: (broke === true ? BROKE : DIRECT).key,
      title: (
        <Link href={`https://github.com/${repo}/commit/${sha}`} target="_blank" rel="noopener">
          {title}
        </Link>
      ),
      detail: said(repo),
    })),
    ...releases.map(({ repo, at }) => ({
      id: `release-${repo}-${at}`,
      at: wall(at),
      kind: RELEASE.key,
      title: '新しい版を出した',
      detail: said(repo),
    })),
  ];
  const kinds = KINDS.filter(({ key }) => events.some(({ kind }) => kind === key));
  const instant = (text: string): number => Date.parse(`${text}Z`) - tz * HOUR;
  const note = (row: EventSpan): string => {
    const red = redMinutes(
      redIn(rows, Math.max(instant(row.start), from), Math.min(instant(row.end), end)),
    );
    return red === 0 ? '' : `CI 落ち ${long(red)}`;
  };
  const reds = rows.red.filter((red) => red.from < end && (red.to ?? rows.now) > from);
  // 分けていないときは、どれか 1 つでも落ちていれば数える
  const branch = `${rows.repo === null ? 'どれかの ' : ''}${rows.branch}`;
  return (
    <Stack gap="xl">
      <Grid column="m">
        <Card>
          <Stat label="入った PR" value={`${pulls.length}本`} />
        </Card>
        {direct.length === 0 ? null : (
          <Card>
            <Stat label="PR を使わずに入れた変更" value={`${direct.length}個`} />
          </Card>
        )}
        <Card>
          <Stat label="リリース" value={`${releases.length}回`} />
        </Card>
        <Card>
          <Stat
            label={`${branch} の CI が落ちていた時間`}
            value={long(redMinutes(redIn(rows, from, end)))}
          />
        </Card>
      </Grid>
      <Card
        title={`${date(from, tz)}から${end === rows.now ? '今' : date(end - 1, tz)}まで`}
        level={2}
        footer={
          <Muted>
            丸の大きさは、PR で変えた量。左の赤い帯は、{branch} の CI
            が落ちていた時間。行を押すと中身が出る。
          </Muted>
        }
      >
        <EventTimeline
          label="入ったものと、壊れていた時間"
          newestFirst
          open={1}
          unit={unitOf(term.last)}
          weekStart={1}
          from={wall(from)}
          to={wall(end - 1)}
          kinds={kinds}
          events={events}
          periods={reds.map(({ repo, from: start, to }) => ({
            id: `${repo}-${start}`,
            label: [nameOf(repo), `${branchOf(repo)} の CI 落ち`].filter(Boolean).join(' '),
            start: wall(start),
            ...(to === null ? {} : { end: wall(to) }),
          }))}
          note={note}
        />
      </Card>
    </Stack>
  );
}
