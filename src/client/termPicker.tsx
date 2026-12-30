/** 見る期間を選ぶ。「直近 7 日」のような長さか、始めと終わりの日で決める。 */
import {
  DateRangePicker,
  Fieldset,
  Menu,
  MenuItem,
  Muted,
  SegmentedControl,
  Stack,
} from '@najimu/ui/preact';
import { useState } from 'preact/hooks';

import { afterEvent, eventsIn, happenedBy, slashed, type TeamEvent } from '../view/events.ts';
import { dayText, type Days, daysOf, readDays, spanName } from '../view/term.ts';
import { useApp, useRepoName } from './context.ts';

const BY_DAY = 'days';

function DayFields({ days }: { days: Days }) {
  const { screen, pickDays } = useApp();
  // 打っている途中は、片方が空になる。そろうまでは、前の期間のまま待つ
  const [draft, setDraft] = useState<{ start: string | undefined; end: string | undefined }>(days);
  const [first, today] = [dayText(screen.first, screen.tz), dayText(screen.now, screen.tz)];
  const wrong =
    draft.start !== undefined && draft.end !== undefined && readDays(draft, screen) === null;
  return (
    <Fieldset
      legend="見る期間"
      {...(wrong ? { error: `${first} から ${today} までの間で、終わりを始めより後にする` } : {})}
    >
      <DateRangePicker
        endLabels={['始めの日', '終わりの日']}
        openLabel="カレンダーを開く"
        min={first}
        max={today}
        today={today}
        invalid={wrong}
        value={draft}
        onChange={(next) => {
          setDraft(next);
          const read = readDays(next, screen);
          if (read !== null) pickDays(read);
        }}
      />
    </Fieldset>
  );
}

const NO_EVENTS: readonly TeamEvent[] = [];
/** 並べて読める数。残りは数だけを書く */
const MOST_NAMED = 3;
const written = ({ day, title }: TeamEvent): string => `${slashed(day)} ${title}`;

/** 起きたことの前と後を比べる。新しいものから並べる */
function EventMenu({
  events,
  onPick,
}: {
  events: readonly TeamEvent[];
  onPick: (days: Days) => void;
}) {
  const { screen } = useApp();
  const able = events.flatMap((event) => {
    const days = afterEvent(event, screen);
    return days === null ? [] : [{ event, days }];
  });
  return able.length === 0 ? null : (
    <Menu label="出来事の前後">
      {able.toReversed().map(({ event, days }) => (
        <MenuItem
          key={`${event.day} ${event.title}`}
          title={written(event)}
          onClick={() => onPick(days)}
        />
      ))}
    </Menu>
  );
}
/** グラフの動きと見くらべられるように、出ている期間に起きたことを書く */
function EventNote({ events }: { events: readonly TeamEvent[] }) {
  const { screen, term } = useApp();
  // まとめでは、どのリポジトリのものかも言う。グラフの印と同じ書き方
  const seen = happenedBy(eventsIn(events, term, screen.tz), screen, useRepoName());
  if (seen.length === 0) return null;
  const rest = seen.length - MOST_NAMED;
  return (
    <Muted>
      この間とその前の出来事:{' '}
      {seen
        .slice(-MOST_NAMED)
        .map(({ day, title }) => `${day} ${title}`)
        .join('、')}
      {rest > 0 ? `、ほか ${rest} つ` : ''}
    </Muted>
  );
}

export function TermPicker() {
  const { screen, view, saveView, term, days, pickDays } = useApp();
  const { events = NO_EVENTS } = screen;
  /** 出来事を選んだ回数。日付の欄を、その日で作り直す。打っている間に作り直すと、欄から外れてしまう */
  const [picked, setPicked] = useState(0);
  return (
    <Stack gap="m">
      {/* 日付の欄と同じ幅まで伸びないように、行に入れる */}
      <Stack row gap="s">
        <SegmentedControl
          label="見る期間"
          items={[
            ...screen.choices.windows.map((hours) => ({
              id: String(hours),
              title: spanName(hours),
            })),
            // 公開のレポートには数え終えた数字だけが入っているので、日を変えて数え直せない
            ...(screen.rows === null ? [] : [{ id: BY_DAY, title: '日付で選ぶ' }]),
          ]}
          value={days === null ? String(view.hours) : BY_DAY}
          onChange={(id) => {
            if (id === BY_DAY) pickDays(days ?? daysOf(term, screen));
            else {
              pickDays(null);
              saveView({ ...view, hours: Number(id) });
            }
          }}
        />
        <EventMenu
          events={events}
          onPick={(next) => {
            pickDays(next);
            setPicked(picked + 1);
          }}
        />
      </Stack>
      {days === null ? null : <DayFields key={picked} days={days} />}
      <EventNote events={events} />
    </Stack>
  );
}
