/** 見る期間を選ぶ。「直近 7 日」のような長さか、始めと終わりの日で決める。 */
import { DateRangePicker, Fieldset, SegmentedControl, Stack } from '@najimu/ui/preact';
import { useState } from 'preact/hooks';

import { dayText, type Days, daysOf, readDays, spanName } from '../view/term.ts';
import { useApp } from './context.ts';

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

export function TermPicker() {
  const { screen, view, saveView, term, days, pickDays } = useApp();
  return (
    <Stack gap="m">
      {/* 日付の欄と同じ幅まで伸びないように、行に入れる */}
      <Stack row>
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
      </Stack>
      {days === null ? null : <DayFields days={days} />}
    </Stack>
  );
}
