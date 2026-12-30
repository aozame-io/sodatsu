/** チームに起きたこと（道具を入れた、決まりを変えた）と、その日の前後を比べる期間。 */
import { DAY, HOUR } from '../time.ts';
import { type Able, dayText, type Days, type Term } from './term.ts';

/** 設定の events に書くもの */
export type TeamEvent = {
  /** 起きた日（`YYYY-MM-DD`） */
  day: string;
  /** 何が起きたか */
  title: string;
  /** そのリポジトリだけのことなら `owner/name`。省くと全部 */
  repo?: string;
};
const TITLE_LIMIT = 60;

/** 設定の間違いを文にする。間違いが無ければ null。中身は、公開の CI のログに出さない */
export function wrongIn(events: readonly TeamEvent[], repos: readonly string[]): string | null {
  const at = events.findIndex(
    ({ day, title, repo }) =>
      !/^\d{4}-\d{2}-\d{2}$/u.test(day) ||
      // 2 月 30 日は、読めても別の日になる
      dayText(Date.parse(`${day}T00:00:00Z`) || 0, 0) !== day ||
      title.trim() === '' ||
      title.length > TITLE_LIMIT ||
      (repo !== undefined && !repos.includes(repo)),
  );
  return at === -1
    ? null
    : `events の ${at + 1} 番目を読めない。day は YYYY-MM-DD、title は 1 文字から ${TITLE_LIMIT} 文字まで、repo は repos に書いた名前にする`;
}

/** そのページに出すもの。古い順。まとめのページ（null）には、全部を出す */
export const eventsFor = (events: readonly TeamEvent[], page: string | null): TeamEvent[] =>
  events
    .filter(({ repo }) => page === null || repo === undefined || repo === page)
    .toSorted((a, b) => a.day.localeCompare(b.day));

const startOf = (day: string): number => Date.parse(`${day}T00:00:00Z`);
const daysBetween = (from: string, to: string): number =>
  Math.round((startOf(to) - startOf(from)) / DAY);
/** これより長くすると、ほかの出来事も混ざりやすい */
const MOST_WEEKS = 4;
/**
 * その日からの期間。その前は、すぐ前の同じ日数になるので、前後の両方にデータがある長さまでにする。
 * 1 週間以上あれば週の数でそろえ、前と後で土日の数が違わないようにする。比べられなければ null
 */
export function afterEvent({ day }: TeamEvent, { first, now, tz }: Able): Days | null {
  const longest = Math.min(
    daysBetween(dayText(first, tz), day),
    daysBetween(day, dayText(now, tz)) + 1,
  );
  if (longest < 1) return null;
  const weeks = Math.min(MOST_WEEKS, Math.floor(longest / 7));
  const count = weeks === 0 ? longest : weeks * 7;
  return { start: day, end: dayText(startOf(day) + (count - 1) * DAY, 0) };
}

/** 見ている期間と、その前に起きたこと */
export const eventsIn = (
  events: readonly TeamEvent[],
  { prev, last }: Pick<Term, 'prev' | 'last'>,
  tz: number,
): TeamEvent[] =>
  events.filter(({ day }) => day >= dayText(prev[0], tz) && day <= dayText(last[1] - 1, tz));

/** 12/5 */
export const slashed = (day: string): string => day.slice(5).split('-').map(Number).join('/');

/** グラフに印を付ける出来事。from から to までが、起きた日 */
export type Happened = { from: number; to: number; day: string; title: string };
/** まだ来ていない日のものは、起きたことではないので抜く */
export const happenedBy = (
  events: readonly TeamEvent[],
  { now, tz }: Pick<Able, 'now' | 'tz'>,
  nameOf: (repo: string) => string = () => '',
): Happened[] =>
  events.flatMap(({ day, title, repo }) => {
    const from = startOf(day) - tz * HOUR;
    const name = repo === undefined ? '' : nameOf(repo);
    return from > now
      ? []
      : [
          {
            from,
            to: from + DAY,
            day: slashed(day),
            title: name === '' ? title : `${title}（${name}）`,
          },
        ];
  });

/** 横の軸の 1 か所。時刻の区切りでなければ、from と to が無い */
export type Place = { label: string; from?: number | undefined; to?: number | undefined };
/** その日がいちばん長く入る所。1 日より細かい区切りでは、その日の最初の所になる */
function placeOf({ from, to }: Happened, places: readonly Place[]): number {
  const shares = places.map((place) =>
    place.from === undefined || place.to === undefined
      ? 0
      : Math.min(to, place.to) - Math.max(from, place.from),
  );
  const most = shares.reduce((a, b) => Math.max(a, b), 0);
  return most === 0 ? -1 : shares.indexOf(most);
}
/**
 * グラフの、出来事の印。at は横の軸の名前。kept は描く所の番号で、数字が無くて抜いた所の出来事は、
 * その次に描く所へ送る。同じ名前の所が 2 つあると、別の日にも線が出るので、付けない
 */
export const marksAt = (
  happened: readonly Happened[],
  places: readonly Place[],
  kept: readonly number[] = places.map((_, i) => i),
): { at: string; label: string }[] =>
  happened.flatMap((one) => {
    const found = placeOf(one, places);
    const label = found === -1 ? undefined : places[kept.find((i) => i >= found) ?? -1]?.label;
    if (label === undefined || places.filter((place) => place.label === label).length > 1)
      return [];
    // 横の軸の名前は間引かれ、週や月にもまとまるので、日付はいつも付ける
    return [{ at: label, label: `${one.day} ${one.title}` }];
  });
