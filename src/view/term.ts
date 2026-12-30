/** 画面で見る期間と、比べる「その前」。「直近 7 日」のような長さか、始めと終わりの日で決める。 */
import type { Span } from '../period.ts';
import { DAY, HOUR, stamp } from '../time.ts';

/** 始めと終わりの日（2026-12-01）。どちらの日も入る */
export type Days = { start: string; end: string };
export type Term = {
  /** Screen の numbers を引く名前 */
  key: string;
  /** 「直近」の長さ（時間）。日で決めた期間なら null */
  hours: number | null;
  last: Span;
  prev: Span;
  /** 「直近7日」「12/1〜12/10」 */
  name: string;
  /** 「その前の7日」 */
  before: string;
  /** 表の列に書く、短い呼び方 */
  short: string;
  /** グラフの棒。古い順で、後ろの半分が last */
  bars: readonly Span[];
};

/** 長さの呼び方。24時間、7日 */
export const spanName = (hours: number): string =>
  hours < 48 ? `${hours}時間` : `${(Math.round(hours / 2.4) / 10).toLocaleString('ja-JP')}日`;

/** 直近を何本の棒に分けるか。7 日と 14 日は 7 本、4 週は週ごと、90 日は 9 日ごと */
const PARTS: Readonly<Record<number, number>> = { 72: 6, 168: 7, 336: 7, 672: 4, 2160: 10 };

/** 直近の長さで決める期間。その前は、すぐ前の同じ長さ */
export function termOf(now: number, hours: number): Term {
  const length = hours * HOUR;
  const parts = PARTS[hours] ?? 8;
  const step = length / parts;
  return {
    key: String(hours),
    hours,
    last: [now - length, now],
    prev: [now - 2 * length, now - length],
    name: `直近${spanName(hours)}`,
    before: `その前の${spanName(hours)}`,
    short: '直近',
    bars: Array.from({ length: parts * 2 }, (_, i): Span => {
      const from = now - (parts * 2 - i) * step;
      return [from, from + step];
    }),
  };
}

/** その時刻の、tz の土地での日 */
export const dayText = (at: number, tz: number): string => stamp(at, tz).slice(0, 10);
const startOf = (day: string, tz: number): number => Date.parse(`${day}T00:00:00Z`) - tz * HOUR;

/** 1 日ごとの棒は、これより多くしない */
const MOST_BARS = 14;
/** 棒 1 本の日数。割り切れる数を選び、無ければ最後の棒が短くなる */
function stepOf(count: number): number {
  const least = Math.ceil(count / MOST_BARS);
  const even = Array.from({ length: least * 2 }, (_, i) => least + i).find(
    (step) => count % step === 0,
  );
  return even ?? least;
}

/**
 * 日で決める期間。その前は、すぐ前の同じ日数。今日までを選んだときは、まだ来ていない時間を入れず、
 * その前も同じ時刻で切る。途中の日と丸 1 日を比べると、減ったように見えるため。
 */
export function termOfDays({ start, end }: Days, now: number, tz: number): Term {
  const from = startOf(start, tz);
  const whole = startOf(end, tz) + DAY - from;
  const to = Math.min(from + whole, now);
  const count = Math.round(whole / DAY);
  const step = stepOf(count);
  const half = (begin: number, finish: number): Span[] =>
    Array.from({ length: Math.ceil(count / step) }, (_, i): Span => {
      const at = begin + i * step * DAY;
      return [Math.min(at, finish), Math.min(at + step * DAY, finish)];
    });
  const year = dayText(now, tz).slice(0, 4);
  const short = (day: string): string => {
    const [y, m, d] = day.split('-').map(Number);
    return `${day.startsWith(year) ? '' : `${y}/`}${m}/${d}`;
  };
  return {
    key: `${start}..${end}`,
    hours: null,
    last: [from, to],
    prev: [from - whole, to - whole],
    name: start === end ? short(start) : `${short(start)}〜${short(end)}`,
    before: `その前の${count}日`,
    short: 'この期間',
    bars: [...half(from - whole, to - whole), ...half(from, to)],
  };
}

/** 選べる日。データの始まりから、レポートを作った日まで */
export type Able = { first: number; now: number; tz: number };

const isDay = (day: unknown): day is string =>
  typeof day === 'string' &&
  /^\d{4}-\d{2}-\d{2}$/u.test(day) &&
  !Number.isNaN(Date.parse(`${day}T00:00:00Z`));

/** 日の組を確かめる。選べなければ null */
export function readDays(value: unknown, { first, now, tz }: Able): Days | null {
  if (typeof value !== 'object' || value === null || !('start' in value) || !('end' in value))
    return null;
  const { start, end } = value;
  if (!isDay(start) || !isDay(end)) return null;
  return dayText(first, tz) <= start && start <= end && end <= dayText(now, tz)
    ? { start, end }
    : null;
}

/** 「直近」の長さに、いちばん近い日の組。「日付で選ぶ」に切り替えたときの、最初の形 */
export function daysOf({ last: [from, to] }: Term, { first, tz }: Able): Days {
  // 直近 7 日は 8 つの日にまたがる。今日を入れて 7 日にする
  const start = Math.max(first, Math.min(to, from + DAY));
  return { start: dayText(start, tz), end: dayText(to, tz) };
}

/** その前の期間に、データの始まりより前が入るとき、そう断る文。入らなければ空 */
export function lackOf({ prev }: Term, first: number, tz: number): string {
  if (prev[0] >= first) return '';
  const [, month, day] = dayText(first, tz).split('-').map(Number);
  // 始まりの日だけが入っていても、比べるものは無いのと同じ
  return prev[1] <= first + DAY
    ? `データは ${month}/${day} からなので、その前とは比べられない。`
    : `データは ${month}/${day} からなので、その前の期間は途中からしか入っていない。`;
}
