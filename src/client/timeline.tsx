/** PR を時間の順に: 1 時間（長いリポジトリでは 1 日か 1 週間）を 1 行にして、入った PR と、既定ブランチが赤かった時間と、リリースを重ねる。 */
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
import { redIn, redMinutes } from './hours.ts';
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
  const { screen } = useApp();
  const rows = useRows();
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
    ...rows.pulls.map((pull) => ({
      id: `pull-${pull.id}`,
      at: wall(pull.merged),
      kind: (pull.firstPass === false ? FELL : PASS).key,
      size: SIZE[pull.weight],
      title: <PullLink pull={pull} />,
      detail: said(pull.repo, `重さは${pull.weight}`, fell(pull, branchOf(pull.repo))),
    })),
    ...rows.direct.map(({ repo, sha, title, at, broke }) => ({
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
    ...rows.releases.map(({ repo, at }) => ({
      id: `release-${repo}-${at}`,
      at: wall(at),
      kind: RELEASE.key,
      title: '新しい版を出した',
      detail: said(repo),
    })),
  ];
  const kinds = KINDS.filter(({ key }) => events.some(({ kind }) => kind === key));
  const note = ({ start, end }: EventSpan): string => {
    const [from, to] = [start, end].map((at) => Date.parse(`${at}Z`) - tz * HOUR);
    const red = redMinutes(redIn(rows, from ?? 0, to ?? 0));
    return red === 0 ? '' : `赤 ${long(red)}`;
  };
  // 分けていないときは、どれか 1 つでも赤ければ赤い
  const branch = `${rows.repo === null ? 'どれかの ' : ''}${rows.branch}`;
  return (
    <Stack gap="xl">
      <Grid column="m">
        <Card>
          <Stat label="入った PR" value={`${rows.pulls.length}本`} />
        </Card>
        {rows.direct.length === 0 ? null : (
          <Card>
            <Stat label="PR を使わずに入れた変更" value={`${rows.direct.length}個`} />
          </Card>
        )}
        <Card>
          <Stat label="リリース" value={`${rows.releases.length}回`} />
        </Card>
        <Card>
          <Stat
            label={`${branch} が赤かった時間`}
            value={long(redMinutes(redIn(rows, rows.first, rows.now)))}
          />
        </Card>
      </Grid>
      <Card
        title={`${date(rows.first, tz)}から今まで`}
        level={2}
        footer={
          <Muted>
            丸の大きさは PR の重さ、左の赤い帯は {branch} が赤かった時間。行を押すと中身が出る。
          </Muted>
        }
      >
        <EventTimeline
          label="入ったものと、壊れていた時間"
          newestFirst
          open={1}
          unit={screen.bucket}
          weekStart={1}
          from={wall(rows.first)}
          to={wall(rows.now)}
          kinds={kinds}
          events={events}
          periods={rows.red.map(({ repo, from, to }) => ({
            id: `${repo}-${from}`,
            label: [nameOf(repo), `${branchOf(repo)} が赤い`].filter(Boolean).join(' '),
            start: wall(from),
            ...(to === null ? {} : { end: wall(to) }),
          }))}
          note={note}
        />
      </Card>
    </Stack>
  );
}
