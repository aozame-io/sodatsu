import { HistoryIcon } from '@najimu/icons/preact';

import type { FileChangeData, TreeFileData } from '../data/types.ts';
import { percent, sum } from '../math.ts';
import { inside } from '../period.ts';
import { definePlugin, type Panel } from '../plugin.ts';
import { categoryOf, isCounted } from '../rules.ts';
import { DAY } from '../time.ts';
import { heaviest, totalOf } from './fileParts.ts';
import { changesTable } from './fileTables.ts';
import { dayOf, mergedOf, perRepo } from './shared.ts';

type File = Pick<TreeFileData, 'path' | 'lines' | 'bytes'> & {
  /** 変わった時刻。新しい順 */
  times: number[];
  /** 足した行と消した行 */
  moved: number;
};
type Data = {
  files: File[];
  /** 新しい順 */
  changes: (FileChangeData & { category: string })[];
  /** 全部の履歴を見たか。違えば、入った PR のファイルだけを見ている */
  whole: boolean;
  now: number;
};

const MOST = 15;
/** これより長く変わっていなければ、触られていないとみなす */
const STILL = 180;
const AGES: readonly (readonly [name: string, to: number])[] = [
  ['30 日以内', 30],
  ['31〜90 日', 90],
  ['91〜180 日', 180],
  ['181 日〜1 年', 365],
  ['1 年より前', Infinity],
];

const touched = (files: readonly File[]): File[] =>
  heaviest(
    files.filter(({ times }) => times.length > 0),
    ({ times }) => times.length,
  );
/** 変更の多い順に 1 割のファイルが、変更の何 % を占めるか */
function crowding(files: readonly File[]): number | null {
  const sorted = touched(files);
  const top = sorted.slice(0, Math.ceil(files.length / 10));
  const count = (own: readonly File[]): number => sum(own.map(({ times }) => times.length));
  return percent(count(top), count(sorted));
}
const ageOf = ({ times }: File, now: number): number => (now - (times[0] ?? now)) / DAY;
const oldest = ({ files, now }: Pick<Data, 'files' | 'now'>): number =>
  files.reduce((days, { times }) => Math.max(days, (now - (times.at(-1) ?? now)) / DAY), 0);
/** できてからそこまで経っていないリポジトリでは、どれも新しいのが当たり前なので、出さない */
const still = ({ files, whole, now }: Omit<Data, 'changes'>): number | null =>
  whole && oldest({ files, now }) > STILL
    ? percent(files.filter((file) => ageOf(file, now) > STILL).length, files.length)
    : null;

export const fileChanges = definePlugin<Data>({
  name: 'file-changes',
  title: 'よく変わるファイル',
  icon: HistoryIcon,
  group: '量と大きさ',
  follows: 'all',
  lead: '既定ブランチに入った変更 1 つを 1 回と数える。生成物などの、数えない種類と、もう無いファイルは除く。',
  async collect({ repo, period }) {
    const { categories, data } = repo;
    const history = await data.fileHistory();
    const fromPulls = async (): Promise<FileChangeData[]> =>
      mergedOf(await repo.pulls())
        .toSorted((a, b) => b.merged - a.merged)
        .flatMap((pr) =>
          pr.files.map(({ name, additions, deletions }) => ({
            at: pr.merged,
            path: name,
            additions,
            deletions,
          })),
        );
    const every = history?.changes ?? (await fromPulls());
    const changes = Map.groupBy(every, ({ path }) => path);
    const found = await data.files();
    return {
      files: found
        .filter(({ path }) => isCounted(categoryOf(path, categories), categories))
        .map(({ path, lines, bytes }) => {
          const mine = changes.get(path) ?? [];
          const moved = sum(mine.map((one) => (one.additions ?? 0) + (one.deletions ?? 0)));
          return { path, lines, bytes, times: mine.map(({ at }) => at), moved };
        }),
      changes: every.map((one) => ({ ...one, category: categoryOf(one.path, categories) })),
      whole: history !== null,
      now: period.now,
    };
  },
  panels(data, { period }) {
    const { files, whole, now } = data;
    const busy = touched(files);
    if (busy.length === 0) return [];
    const recent = ({ times }: File): number =>
      times.filter((at) => inside(at, period.last)).length;
    const panels: Panel[] = [
      {
        type: 'stat',
        label: '変更の多い 1 割のファイルが占める変更',
        value: crowding(files),
        unit: '%',
        hint: '大きいほど、同じ所ばかりを直している',
      },
    ];
    if (still(data) !== null)
      panels.push({
        type: 'stat',
        label: `${STILL} 日より長く変わっていないファイル`,
        value: still(data),
        unit: '%',
        hint: '落ち着いているのか、使われていないのかは、これだけでは分からない',
      });
    panels.push({
      type: 'table',
      title: 'よく変わるファイル',
      head: ['ファイル', `直近${period.label}（回）`, '全部（回）', '動いた行', 'いまの行'],
      rows: busy
        .slice(0, MOST)
        .map((file) => [file.path, recent(file), file.times.length, file.moved, file.lines]),
    });
    // 行が分からなければ、長くてよく変わるものは選べない
    const often = busy.slice(0, Math.ceil(files.length / 10));
    const risky = often.filter(({ lines, times }) => (lines ?? 0) >= 300 && times.length >= 5);
    if (risky.length > 0)
      panels.push({
        type: 'table',
        title: '長くて、よく変わるファイル（分ける候補）',
        head: ['ファイル', 'いまの行', '全部（回）'],
        rows: heaviest(risky, ({ lines, times }) => (lines ?? 0) * times.length)
          .slice(0, MOST)
          .map(({ path, lines, times }) => [path, lines, times.length]),
      });
    if (!whole) {
      panels.push({
        type: 'text',
        text: '全部の履歴があるクローンが無いので、入った PR のファイルだけで数えた。名前が変わる前の変更と、直接入れた変更は入らない。最後に変わった日は出していない。',
      });
      return panels;
    }
    if (oldest(data) <= (AGES[0]?.[1] ?? 0)) return panels;
    const groups = AGES.map(([name, to], i) => {
      const from = AGES[i - 1]?.[1] ?? -Infinity;
      const mine = files.filter((file) => {
        const days = ageOf(file, now);
        return days > from && days <= to;
      });
      return [name, mine.length, totalOf(mine).lines];
    });
    panels.push(
      {
        type: 'table',
        title: '最後に変わってから',
        head: ['長さ', 'ファイル', '行'],
        rows: groups,
      },
      {
        type: 'table',
        title: '長く変わっていないファイル',
        head: ['ファイル', '最後に変わった日', '行'],
        folded: true,
        rows: heaviest(
          files.filter(({ times }) => times.length > 0),
          (file) => ageOf(file, now),
        )
          .slice(0, MOST)
          .map(({ path, times, lines }) => [path, dayOf(times[0] ?? now, period.tz), lines]),
      },
    );
    return panels;
  },
  tables: ({ changes, whole }) => (changes.length === 0 ? [] : [changesTable(changes, whole)]),
  overview: (all) => [
    perRepo(
      '全期間',
      ['変わったファイル', '多い 1 割が占める変更（%）', `${STILL} 日より長く変わっていない（%）`],
      all,
      (data) => {
        const files = data.flatMap((d) => d.files);
        const whole = data.every((d) => d.whole);
        const now = data[0]?.now ?? 0;
        return [
          touched(files).length,
          [crowding(files), touched(files).length],
          [still({ files, whole, now }), files.length],
        ];
      },
    ),
  ],
});
