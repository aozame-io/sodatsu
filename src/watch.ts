/** 見張り。使う人が決めた数え方と線で、越えた（下回った）ものを知らせの先頭に載せる。 */
import { answer } from './bi/answer.ts';
import type { Query } from './bi/query.ts';
import { readQuery } from './bi/readQuery.ts';
import { apart, writerOf } from './bi/shape.ts';
import type { Table } from './bi/table.ts';
import { messageOf } from './errors.ts';
import type { Finding } from './plugin.ts';
import { spanName, termOf } from './view/term.ts';

export type Watch = {
  title: string;
  /** 数え方。ボードの、表から作るパネルの query と同じ形。by で分けると、組ごとに見る */
  query: Query;
  /** これを越えたら知らせる */
  over?: number;
  /** これを下回ったら知らせる */
  under?: number;
  /** 直近の長さ（時間）。省くと、レポートの「直近」と同じ */
  hours?: number;
};
/** Finding の plugin に入れる名前。プラグインではないので、使えない字を入れて重ならないようにする */
export const WATCH = '見張り:';
const MOST_NAMED = 5;
const TITLE_LIMIT = 60;

/** 設定の間違いを文にする。無ければ null */
export function wrongWatch(watches: readonly Watch[]): string | null {
  const wrong = watches.map(({ title, query, over, under, hours = 1 }): string | null => {
    if (typeof title !== 'string' || title.trim() === '' || title.length > TITLE_LIMIT)
      return `title は 1 文字から ${TITLE_LIMIT} 文字まで`;
    const lines = [over, under].filter((line) => line !== undefined);
    if (lines.length !== 1 || !lines.every(Number.isFinite))
      return 'over か under の、どちらか 1 つを数字で書く';
    if (!(hours > 0)) return 'hours は 0 より大きい数字にする';
    try {
      const { split, more, after } = readQuery(query);
      return split === undefined && more === undefined && after === undefined
        ? null
        : 'query に split、more、after は書けない。1 つの数にする';
    } catch (error) {
      return messageOf(error);
    }
  });
  const at = wrong.findIndex((one) => one !== null);
  return at === -1 ? null : `watch の ${at + 1} 番目: ${wrong[at]}`;
}

export type Asking = {
  now: number;
  tz: number;
  /** レポートの「直近」の長さ */
  hours: number;
  since: number;
  /** どのリポジトリにもある表。ここにあって tables に無ければ、そのリポジトリには関係が無い */
  known: ReadonlySet<string>;
};
/** 1 つのリポジトリの見張り。notes は、数え切れていないことの注意 */
export function watched(
  watches: readonly Watch[],
  tables: readonly Table[],
  { now, tz, hours, since, known }: Asking,
): { findings: Finding[]; notes: string[] } {
  const findings: Finding[] = [];
  const notes: string[] = [];
  const say = (tone: Finding['tone'], text: string): void => {
    findings.push({ tone, text, plugin: WATCH });
  };
  watches.forEach(({ title, query, over, under, hours: own = hours }) => {
    const { table, join } = query;
    if ([table, ...(join === undefined ? [] : [join.table])].some(isElsewhere)) return;
    try {
      const all = answer(tables, { ...query, limit: 200 }, { term: termOf(now, own), tz, since });
      const got = apart(all).now;
      const write = writerOf(got);
      const crossed = got.groups.flatMap(({ label, rest }, i) => {
        const value = got.series[0]?.values[i] ?? null;
        const isOver = value !== null && over !== undefined && value > over;
        const isUnder = value !== null && under !== undefined && value < under;
        return rest !== true && value !== null && (isOver || isUnder) ? [{ label, value }] : [];
      });
      notes.push(...got.notes.map((note) => `見張り「${title}」: ${note}`));
      if (crossed.length === 0) return;
      const line =
        over === undefined
          ? `決めた ${write(under ?? 0)}を下回っている`
          : `決めた ${write(over)}を越えている`;
      // 期間で絞る列が無い表は、いまの状態
      const time = query.time === undefined ? got.from.time : query.time;
      const when = time === undefined || time === null ? 'いま' : `直近${spanName(own)}`;
      if (query.by === undefined) {
        say('bad', `「${title}」が ${write(crossed[0]?.value ?? 0)}で、${line}（${when}）`);
        return;
      }
      const named = crossed
        .toSorted((a, b) => (over === undefined ? a.value - b.value : b.value - a.value))
        .slice(0, MOST_NAMED)
        .map(({ label, value }) => `${label} ${write(value)}`);
      const more = crossed.length - named.length;
      say(
        'bad',
        `「${title}」で、${line}: ${named.join('、')}${more > 0 ? `、ほか ${more} つ` : ''}（${when}）`,
      );
    } catch (error) {
      // 黙って見逃すと、越えていないように見える
      say('neutral', `「${title}」を数えられなかった。${messageOf(error)}`);
    }
  });
  return { findings, notes };

  function isElsewhere(id: string): boolean {
    return known.has(id) && !tables.some((table) => table.id === id);
  }
}
