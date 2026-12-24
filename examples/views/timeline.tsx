/** たどる: 1 時間を 1 行にして、入った PR と、既定ブランチが赤かった時間と、リリースを重ねる。 */
import { Stack } from '@soroe/ui/preact';
import { Fragment } from 'preact';
import { useState } from 'preact/hooks';

import { floor, HOUR } from '../../src/time.ts';
import { clock, date, dayOf, fell } from './metrics.ts';
import { useApp } from './parts.tsx';
import type { PullRow, Rows } from './rows.ts';

type Red = { from: number; to: number };
type Hour = { at: number; pulls: PullRow[]; releases: number[]; red: Red[] };

export function hoursOf(rows: Rows): Hour[] {
  const { tz, now } = rows;
  const red = rows.red.map(({ from, to }) => ({ from, to: to ?? now }));
  const out: Hour[] = [];
  const start = (at: number): number => floor(at, 'hour', tz);
  const byHour = Map.groupBy(rows.pulls, (pr) => start(pr.merged));
  for (let at = start(now); at >= start(rows.first); at -= HOUR) {
    const end = Math.min(at + HOUR, now);
    out.push({
      at,
      pulls: (byHour.get(at) ?? []).toSorted((a, b) => a.merged - b.merged),
      releases: rows.releases.filter((r) => r >= at && r < at + HOUR),
      red: red
        .filter((r) => r.from < end && r.to > at)
        .map((r) => ({ from: Math.max(r.from, at), to: Math.min(r.to, end) })),
    });
  }
  return out;
}

const SIZE = { 小: '', 中: 'm', 大: 'l' } as const;
const redMinutes = (hour: Hour): number =>
  Math.round(hour.red.reduce((s, r) => s + (r.to - r.from), 0) / 60_000);
const quiet = (hour: Hour): boolean =>
  hour.pulls.length === 0 && hour.releases.length === 0 && hour.red.length === 0;

function Events({ hour }: { hour: Hour }) {
  const { rows, openPull } = useApp();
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
      ...(from >= hour.at && from < hour.at + HOUR
        ? [{ at: from, node: <span class="plain">{rows.branch} が赤くなった</span> }]
        : []),
      ...(to !== null && to >= hour.at && to < hour.at + HOUR
        ? [{ at: to, node: <span class="plain">{rows.branch} が緑に戻った</span> }]
        : []),
    ]),
  ].toSorted((a, b) => b.at - a.at);
  return (
    <ul class="events">
      {events.length === 0 ? <li>この間に始まったことは無い</li> : null}
      {events.map(({ at, node }, i) => (
        <li key={i}>
          <span class="muted num">{clock(at, rows.tz)}</span>
          {node}
        </li>
      ))}
    </ul>
  );
}

function Row({ hour, open, toggle }: { hour: Hour; open: boolean; toggle: () => void }) {
  const { rows } = useApp();
  const red = redMinutes(hour);
  const side = [
    ...(hour.releases.length > 0 ? [`リリース${hour.releases.length > 1 ? hour.releases.length : ''}`] : []),
    ...(red > 0 ? [`赤 ${red}分`] : []),
  ];
  const label = new Date(hour.at + rows.tz * HOUR).getUTCHours();
  return (
    <li>
      <button
        type="button"
        class="hour"
        aria-expanded={open}
        aria-label={`${label}時台。PR ${hour.pulls.length}本。${side.join('。')}`}
        onClick={toggle}
      >
        <span class="at num">{label}時</span>
        <span class="strip">
          {hour.red.map((r) => (
            <i
              key={r.from}
              style={{
                bottom: `${((r.from - hour.at) / HOUR) * 100}%`,
                height: `${((r.to - r.from) / HOUR) * 100}%`,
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
  const { rows } = useApp();
  const hours = hoursOf(rows);
  const [open, setOpen] = useState<number | null>(hours.find((h) => h.pulls.length > 0)?.at ?? null);
  const days = [...Map.groupBy(hours, (h) => dayOf(h.at, rows.tz)).values()];
  const total = Math.round(hours.reduce((s, h) => s + redMinutes(h), 0) / 6) / 10;
  return (
    <Stack gap="l">
      <p>
        {date(rows.first, rows.tz)}から今まで。入った PR は {rows.pulls.length} 本、リリースは{' '}
        {rows.releases.length} 回、{rows.branch} が赤かったのは合わせて {total} 時間。
      </p>
      <div class="legend">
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
          const items: (Hour | Hour[])[] = [];
          for (const hour of list) {
            const before = items.at(-1);
            if (!quiet(hour)) items.push(hour);
            else if (Array.isArray(before)) before.push(hour);
            else items.push([hour]);
          }
          const day = list[0] as Hour;
          return (
            <Fragment key={day.at}>
              <h2 class="day">
                {date(day.at, rows.tz)}{' '}
                <span class="muted">PR {list.reduce((s, h) => s + h.pulls.length, 0)} 本</span>
              </h2>
              <ul class="hours">
                {items.map((item) =>
                  Array.isArray(item) ? (
                    <li class="quiet" key={item[0]?.at}>
                      <span />
                      <span class="strip" />
                      <span class="muted">{item.length}時間、動きなし</span>
                    </li>
                  ) : (
                    <Row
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
