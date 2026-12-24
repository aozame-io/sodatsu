/** たどる: 1 時間（長いリポジトリでは 1 日か 1 週間）を 1 行にして、入った PR と、既定ブランチが赤かった時間と、リリースを重ねる。 */
import { Stack } from '@soroe/ui/preact';
import { Fragment } from 'preact';
import { useState } from 'preact/hooks';

import { type Bucket, BUCKET_LABEL, BUCKET_MS, floor, HOUR } from '../time.ts';
import { clock, date, dayOf, fell, long } from '../view/metrics.ts';
import { useApp, useRows } from './parts.tsx';
import type { PullRow, Rows } from '../view/rows.ts';

type Red = { from: number; to: number };
/** 1 行。区切りが日や週のときも、これを使う */
type Row = { at: number; pulls: PullRow[]; releases: number[]; red: Red[] };

export function rowsBy(rows: Rows, bucket: Bucket): Row[] {
  const { tz, now } = rows;
  const red = rows.red.map(({ from, to }) => ({ from, to: to ?? now }));
  const out: Row[] = [];
  const width = BUCKET_MS[bucket];
  const start = (at: number): number => floor(at, bucket, tz);
  const byHour = Map.groupBy(rows.pulls, (pr) => start(pr.merged));
  for (let at = start(now); at >= start(rows.first); at -= width) {
    const end = Math.min(at + width, now);
    out.push({
      at,
      pulls: (byHour.get(at) ?? []).toSorted((a, b) => a.merged - b.merged),
      releases: rows.releases.filter((r) => r >= at && r < at + width),
      red: red
        .filter((r) => r.from < end && r.to > at)
        .map((r) => ({ from: Math.max(r.from, at), to: Math.min(r.to, end) })),
    });
  }
  return out;
}

const SIZE = { 小: '', 中: 'm', 大: 'l' } as const;
const redMinutes = (hour: Row): number =>
  Math.round(hour.red.reduce((s, r) => s + (r.to - r.from), 0) / 60_000);
const quiet = (hour: Row): boolean =>
  hour.pulls.length === 0 && hour.releases.length === 0 && hour.red.length === 0;

const quietName = (count: number, bucket: Bucket): string =>
  `${count}${{ hour: '時間', day: '日', week: '週間' }[bucket]}`;

function Events({ hour }: { hour: Row }) {
  const { screen, openPull } = useApp();
  const rows = useRows();
  const { bucket } = screen;
  const end = hour.at + BUCKET_MS[bucket];
  const time = (at: number): string =>
    bucket !== 'week' ? clock(at, rows.tz) : `${date(at, rows.tz)} ${clock(at, rows.tz)}`;
  const events = [
    ...hour.pulls.map((pull) => ({
      at: pull.merged,
      node: (
        <button type="button" class="pull tall" onClick={() => openPull(pull)}>
          <span class="name">{pull.title}</span>
          <span class="note">{fell(pull, rows.branch)}</span>
        </button>
      ),
    })),
    ...hour.releases.map((at) => ({ at, node: <strong class="plain">リリース</strong> })),
    ...rows.red.flatMap(({ from, to }) => [
      ...(from >= hour.at && from < end
        ? [{ at: from, node: <span class="plain">{rows.branch} が赤くなった</span> }]
        : []),
      ...(to !== null && to >= hour.at && to < end
        ? [{ at: to, node: <span class="plain">{rows.branch} が緑に戻った</span> }]
        : []),
    ]),
  ].toSorted((a, b) => b.at - a.at);
  return (
    <ul class={bucket === 'week' ? 'events dated' : 'events'}>
      {events.length === 0 ? <li>この間に始まったことは無い</li> : null}
      {events.map(({ at, node }, i) => (
        <li key={i}>
          <span class="muted digits">{time(at)}</span>
          {node}
        </li>
      ))}
    </ul>
  );
}

function Line({ hour, open, toggle }: { hour: Row; open: boolean; toggle: () => void }) {
  const { bucket } = useApp().screen;
  const { tz } = useRows();
  const width = BUCKET_MS[bucket];
  const red = redMinutes(hour);
  const side = [
    ...(hour.releases.length > 0 ? [`リリース${hour.releases.length > 1 ? hour.releases.length : ''}`] : []),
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
        aria-label={`${label}から${BUCKET_LABEL[bucket]}。PR ${hour.pulls.length}本。${side.join('。')}`}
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
            <i key={pr.number} class={`mark ${SIZE[pr.weight]} ${pr.firstPass === false ? 'bad' : ''}`} />
          ))}
        </span>
        <span class="side">{side.map((text) => <div key={text}>{text}</div>)}</span>
      </button>
      {open ? <Events hour={hour} /> : null}
    </li>
  );
}

export function TimelineView() {
  const { bucket } = useApp().screen;
  const rows = useRows();
  const hours = rowsBy(rows, bucket);
  const [open, setOpen] = useState<number | null>(hours.find((h) => h.pulls.length > 0)?.at ?? null);
  // 1 時間ずつなら日で、1 日か 1 週間ずつなら月でまとめる
  const month = (at: number): string => new Date(at + rows.tz * HOUR).toISOString().slice(0, 7);
  const days = [
    ...Map.groupBy(hours, (h) => (bucket === 'hour' ? dayOf(h.at, rows.tz) : month(h.at))).values(),
  ];
  const total = hours.reduce((s, h) => s + redMinutes(h), 0);
  return (
    <Stack gap="l">
      <p>
        {date(rows.first, rows.tz)}から今まで。入った PR は {rows.pulls.length} 本、リリースは{' '}
        {rows.releases.length} 回、{rows.branch} が赤かったのは合わせて {long(total)}。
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
        <span>
          <i class="mark red" />
          {rows.branch} が赤い
        </span>
        <span>丸の大きさは PR の重さ。行を押すと中身が出る</span>
      </div>
      <div>
        {days.map((list) => {
          const items: (Row | Row[])[] = [];
          for (const hour of list) {
            const before = items.at(-1);
            if (!quiet(hour)) items.push(hour);
            else if (Array.isArray(before)) before.push(hour);
            else items.push([hour]);
          }
          const day = list[0] as Row;
          return (
            <Fragment key={day.at}>
              <h2 class="day">
                {bucket === 'hour' ? date(day.at, rows.tz) : month(day.at).replace('-', '年') + '月'}{' '}
                <span class="muted">PR {list.reduce((s, h) => s + h.pulls.length, 0)} 本</span>
              </h2>
              <ul class="hours">
                {items.map((item) =>
                  Array.isArray(item) ? (
                    <li class="quiet" key={item[0]?.at}>
                      <span />
                      <span class="strip" />
                      <span class="muted">{quietName(item.length, bucket)}、動きなし</span>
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
