/** たどる: 1 時間（長いリポジトリでは 1 日か 1 週間）を 1 行にして、入った PR と、既定ブランチが赤かった時間と、リリースを重ねる。 */
import {
  CheckCheckIcon,
  CheckIcon,
  CloseIcon,
  LogInIcon,
  TagIcon,
  WarningIcon,
} from '@soroe/icons/preact';
import { Badge, Card, Heading, Link, List, Muted, Stack } from '@soroe/ui/preact';
import { type ComponentChildren, Fragment, type VNode } from 'preact';
import { useState } from 'preact/hooks';

import { type Bucket, BUCKET_LABEL, BUCKET_MS, floor, HOUR, steps } from '../time.ts';
import { clock, date, dayOf, fell, long } from '../view/metrics.ts';
import type { DirectRow, PullRow, Rows } from '../view/rows.ts';
import { PullLink, RepoFilter, useApp, useRepoName, useRows } from './parts.tsx';

type Red = { from: number; to: number };
/** 1 行。区切りが日や週のときも、これを使う */
type Row = {
  at: number;
  pulls: PullRow[];
  direct: DirectRow[];
  releases: Rows['releases'];
  red: Red[];
};

export function rowsBy(rows: Rows, bucket: Bucket): Row[] {
  const { tz, now } = rows;
  const red = rows.red.map(({ from, to }) => ({ from, to: to ?? now }));
  const width = BUCKET_MS[bucket];
  const start = (at: number): number => floor(at, bucket, tz);
  const byHour = Map.groupBy(rows.pulls, (pr) => start(pr.merged));
  const direct = Map.groupBy(rows.direct, (one) => start(one.at));
  // 新しい順
  const slots = steps(start(rows.first), start(now), width).toReversed();
  return slots.map((at) => {
    const end = Math.min(at + width, now);
    return {
      at,
      pulls: (byHour.get(at) ?? []).toSorted((a, b) => a.merged - b.merged),
      direct: direct.get(at) ?? [],
      releases: rows.releases.filter((r) => r.at >= at && r.at < at + width),
      red: red
        .filter((r) => r.from < end && r.to > at)
        .map((r) => ({ from: Math.max(r.from, at), to: Math.min(r.to, end) })),
    };
  });
}

const SIZE = { 小: '', 中: 'm', 大: 'l' } as const;
/** どれかが赤かった分。いくつものリポジトリが同時に赤くても、二重には数えない */
export function redMinutes({ red }: Pick<Row, 'red'>): number {
  let [sum, end] = [0, -Infinity];
  // oxlint-disable-next-line no-restricted-syntax -- 重なりを除くため、ここまでの終わりを持って進む
  for (const { from, to } of red.toSorted((a, b) => a.from - b.from)) {
    sum += Math.max(0, to - Math.max(from, end));
    end = Math.max(end, to);
  }
  return Math.round(sum / 60_000);
}
const quiet = (hour: Row): boolean =>
  hour.pulls.length === 0 &&
  hour.direct.length === 0 &&
  hour.releases.length === 0 &&
  hour.red.length === 0;

const quietName = (count: number, bucket: Bucket): string =>
  `${count}${{ hour: '時間', day: '日', week: '週間' }[bucket]}`;

function Events({ hour }: { hour: Row }) {
  const { screen } = useApp();
  const rows = useRows();
  const { bucket } = screen;
  const nameOf = useRepoName();
  const end = hour.at + BUCKET_MS[bucket];
  /** まとめのページでは、頭にリポジトリの名前を付ける */
  const said = (repo: string, text: string): string =>
    [nameOf(repo), text].filter(Boolean).join('・');
  const branchOf = (repo: string): string =>
    screen.members.find((one) => one.repo === repo)?.branch ?? rows.branch;
  const time = (at: number): string =>
    bucket === 'week' ? `${date(at, rows.tz)} ${clock(at, rows.tz)}` : clock(at, rows.tz);
  const events: {
    at: number;
    title: ComponentChildren;
    more?: string;
    tone?: 'success' | 'danger';
    icon: VNode;
  }[] = [
    ...hour.pulls.map((pull) => ({
      at: pull.merged,
      title: <PullLink pull={pull} />,
      more: said(pull.repo, fell(pull, branchOf(pull.repo))),
      ...(pull.firstPass === false
        ? { tone: 'danger' as const, icon: <CloseIcon /> }
        : { icon: <CheckIcon /> }),
    })),
    ...hour.direct.map(({ repo, sha, title, at, broke }) => ({
      at,
      title: (
        <Link href={`https://github.com/${repo}/commit/${sha}`} target="_blank" rel="noopener">
          {title}
        </Link>
      ),
      more: said(
        repo,
        `PR を使わずに入れた${broke === true ? `。${branchOf(repo)} の CI が落ちた` : ''}`,
      ),
      ...(broke === true
        ? { tone: 'danger' as const, icon: <CloseIcon /> }
        : { icon: <LogInIcon /> }),
    })),
    ...hour.releases.map(({ repo, at }) => ({
      at,
      title: 'リリース',
      more: nameOf(repo),
      icon: <TagIcon />,
    })),
    ...rows.red.flatMap(({ repo, from, to }) => [
      ...(from >= hour.at && from < end
        ? [
            {
              at: from,
              title: `${branchOf(repo)} が赤くなった`,
              more: nameOf(repo),
              tone: 'danger' as const,
              icon: <WarningIcon />,
            },
          ]
        : []),
      ...(to !== null && to >= hour.at && to < end
        ? [
            {
              at: to,
              title: `${branchOf(repo)} が緑に戻った`,
              more: nameOf(repo),
              tone: 'success' as const,
              icon: <CheckCheckIcon />,
            },
          ]
        : []),
    ]),
  ].toSorted((a, b) => b.at - a.at);
  return (
    <div class="events">
      <Card>
        {/* Soroe の Timeline は、題名が折り返すと印と線がずれるので、直るまで List で並べる */}
        <List
          label="この間にあったこと"
          items={events.map((event, i) => ({ id: String(i), event }))}
          empty={<Muted>この間に始まったことは無い</Muted>}
        >
          {({ event: { at, title, more, tone, icon } }) => (
            <>
              <Badge icon={icon} tone={tone ?? 'neutral'}>
                {time(at)}
              </Badge>
              <span>
                {title} {more === undefined || more === '' ? null : <Muted>{more}</Muted>}
              </span>
            </>
          )}
        </List>
      </Card>
    </div>
  );
}

function Line({ hour, open, toggle }: { hour: Row; open: boolean; toggle: () => void }) {
  const { bucket } = useApp().screen;
  const { tz } = useRows();
  const width = BUCKET_MS[bucket];
  const red = redMinutes(hour);
  const side = [
    ...(hour.releases.length > 0
      ? [`リリース${hour.releases.length > 1 ? hour.releases.length : ''}`]
      : []),
    ...(red > 0 ? [`赤 ${long(red)}`] : []),
  ];
  const start = new Date(hour.at + tz * HOUR);
  const label = bucket === 'hour' ? `${start.getUTCHours()}時` : `${start.getUTCDate()}日`;
  return (
    <li>
      <button
        type="button"
        class="hour"
        aria-expanded={open}
        aria-label={`${label}から${BUCKET_LABEL[bucket]}。PR ${hour.pulls.length}本。${hour.direct.length === 0 ? '' : `直接 ${hour.direct.length}個。`}${side.join('。')}`}
        onClick={toggle}
      >
        <span class="at digits">{label}</span>
        <span class="strip">
          {hour.red.map((r) => (
            <i
              key={r.from}
              style={{
                bottom: `${((r.from - hour.at) / width) * 100}%`,
                height: `${((r.to - r.from) / width) * 100}%`,
              }}
            />
          ))}
        </span>
        <span class="dots">
          {hour.pulls.map((pr) => (
            <i
              key={pr.id}
              class={`mark ${SIZE[pr.weight]} ${pr.firstPass === false ? 'bad' : ''}`}
            />
          ))}
          {hour.direct.map(({ sha, broke }) => (
            <i key={sha} class={`mark direct ${broke === true ? 'bad' : ''}`} />
          ))}
        </span>
        <span class="side">
          {side.map((text) => (
            <div key={text}>{text}</div>
          ))}
        </span>
      </button>
      {open ? <Events hour={hour} /> : null}
    </li>
  );
}

export function TimelineView() {
  return (
    <RepoFilter>
      <Timeline />
    </RepoFilter>
  );
}

function Timeline() {
  const { bucket } = useApp().screen;
  const rows = useRows();
  const hours = rowsBy(rows, bucket);
  const [open, setOpen] = useState<number | null>(
    hours.find((h) => h.pulls.length + h.direct.length > 0)?.at ?? null,
  );
  // 分けていないときは、どれか 1 つでも赤ければ赤い
  const red = `${rows.repo === null ? 'どれかの ' : ''}${rows.branch}`;
  // 1 時間ずつなら日で、1 日か 1 週間ずつなら月でまとめる
  const month = (at: number): string => new Date(at + rows.tz * HOUR).toISOString().slice(0, 7);
  const days = [
    ...Map.groupBy(hours, (h) => (bucket === 'hour' ? dayOf(h.at, rows.tz) : month(h.at))).values(),
  ];
  const total = hours.reduce((s, h) => s + redMinutes(h), 0);
  return (
    <Stack gap="l">
      <p>
        {date(rows.first, rows.tz)}から今まで。入った PR は {rows.pulls.length} 本、
        {rows.direct.length === 0 ? '' : `PR を使わずに入れた変更は ${rows.direct.length} 個、`}
        リリースは {rows.releases.length} 回、{red} が赤かったのは合わせて {long(total)}。
      </p>
      <div class="key">
        <span>
          <i class="mark" />
          一発で通った PR
        </span>
        <span>
          <i class="mark bad" />
          CI が落ちた PR
        </span>
        {rows.direct.length === 0 ? null : (
          <span>
            <i class="mark direct" />
            PR を使わずに入れた変更
          </span>
        )}
        <span>
          <i class="mark red" />
          {red} が赤い
        </span>
        <span>丸の大きさは PR の重さ。行を押すと中身が出る</span>
      </div>
      <div>
        {days.map((list) => {
          const items: (Row | Row[])[] = [];
          // oxlint-disable-next-line no-restricted-syntax -- 続いている静かな行を、前の行と 1 つにまとめる
          for (const hour of list) {
            const before = items.at(-1);
            if (!quiet(hour)) items.push(hour);
            else if (Array.isArray(before)) before.push(hour);
            else items.push([hour]);
          }
          const [day] = list;
          if (day === undefined) return null;
          return (
            <Fragment key={day.at}>
              <div class="day">
                <Heading level={2}>
                  {bucket === 'hour'
                    ? date(day.at, rows.tz)
                    : `${month(day.at).replace('-', '年')}月`}{' '}
                  <Muted>PR {list.reduce((s, h) => s + h.pulls.length, 0)} 本</Muted>
                </Heading>
              </div>
              <ul class="hours">
                {items.map((item) =>
                  Array.isArray(item) ? (
                    <li class="quiet" key={item[0]?.at}>
                      <span />
                      <span class="strip" />
                      <Muted>{quietName(item.length, bucket)}、動きなし</Muted>
                    </li>
                  ) : (
                    <Line
                      key={item.at}
                      hour={item}
                      open={open === item.at}
                      toggle={() => setOpen(open === item.at ? null : item.at)}
                    />
                  ),
                )}
              </ul>
            </Fragment>
          );
        })}
      </div>
    </Stack>
  );
}
