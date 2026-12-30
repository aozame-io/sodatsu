import { CodeIcon } from '@najimu/icons/preact';

import { isShallow } from '../data/git.ts';
import { percent, sum } from '../math.ts';
import { inside, type Period, type Point } from '../period.ts';
import { definePlugin, type Panel } from '../plugin.ts';
import { categoryNames, categoryOf, isCounted } from '../rules.ts';
import { BUCKET_MS, DAY, floor, short } from '../time.ts';
import { type Fate, type Work, readHistory } from './history.ts';
import { type Merged, mergedOf, mid, perRepo } from './shared.ts';

/** 区切りごとの合計。何も無い区切りも 0 で並べる */
export function totals(
  values: readonly (readonly [at: number, value: number])[],
  { bucket, tz }: Pick<Period, 'bucket' | 'tz'>,
): Point[] {
  const slots = new Map<number, number>();
  values.forEach(([at, value]) => {
    const start = floor(at, bucket, tz);
    slots.set(start, (slots.get(start) ?? 0) + value);
  });
  const starts = [...slots.keys()].toSorted((a, b) => a - b);
  const [first, last] = [starts[0], starts.at(-1)];
  if (first === undefined || last === undefined) return [];
  return Array.from({ length: Math.round((last - first) / BUCKET_MS[bucket]) + 1 }, (_, i) => {
    const at = first + i * BUCKET_MS[bucket];
    return { label: short(at, bucket, tz), value: slots.get(at) ?? 0 };
  });
}

type Row = {
  merged: number;
  commits: number;
  after: number;
  add: Record<string, number>;
  del: Record<string, number>;
};
type Data = {
  rows: Row[];
  commits: number[];
  names: string[];
  fates: Fate[] | null;
  works: Work[];
  shallow: boolean;
  window: number;
};

const portion = (list: readonly Work[], of: (work: Work) => number): number | null =>
  percent(sum(list.map(of)), sum(list.map(({ fresh, young, old }) => fresh + young + old)));

function breakdown(works: readonly Work[], span: string, { last, prev, label }: Period): Panel {
  const kinds: readonly (readonly [name: string, of: (work: Work) => number])[] = [
    ['新しく増えた行', ({ fresh }) => fresh],
    [`入って ${span}以内の行の書き直し`, ({ young }) => young],
    ['それより古い行の書き直し', ({ old }) => old],
  ];
  const during = (time: Period['last']): Work[] => works.filter(({ at }) => inside(at, time));
  return {
    type: 'table',
    title: '変えた行の内訳（既定ブランチ）',
    head: ['何を変えたか', `直近${label}（%）`, 'その前（%）', '全履歴（%）', '全履歴の行'],
    rows: kinds.map(([name, of]) => [
      name,
      portion(during(last), of),
      portion(during(prev), of),
      portion(works, of),
      sum(works.map(of)),
    ]),
  };
}

const linesOf = (row: Row, of: 'add' | 'del'): number => sum(Object.values(row[of]));
const rowsIn = (data: readonly Data[]): Row[] => data.flatMap((d) => d.rows);
const totalOf = (list: readonly Row[], of: 'add' | 'del'): number =>
  sum(list.flatMap((row) => Object.values(row[of])));

export const codeChanges = definePlugin<Data>({
  name: 'code-changes',
  title: 'コミットと変更した行',
  icon: CodeIcon,
  group: '量と大きさ',
  follows: 'all',
  lead: '多いほど良いという数字ではない。生成物などの、数えない種類は除く。',
  async collect({ repo, period }) {
    const { categories } = repo;
    const pulls = await repo.pulls();
    // 積んだ PR には同じコミットが入っているので、sha で 1 つにする
    const own = new Map(
      pulls.flatMap((pr) =>
        pr.commits.filter(({ merge }) => !merge).map(({ sha, at }) => [sha, at] as const),
      ),
    );
    const linesBy = (pr: Merged, of: 'additions' | 'deletions'): Record<string, number> => {
      const found: Record<string, number> = {};
      pr.files.forEach((file) => {
        const category = categoryOf(file.name, categories);
        if (isCounted(category, categories)) found[category] = (found[category] ?? 0) + file[of];
      });
      return found;
    };
    const window = period.bucket === 'hour' ? DAY : 14 * DAY;
    const { clone } = repo.options;
    const shallow = clone !== undefined && (await isShallow(clone));
    const history =
      clone === undefined || shallow
        ? null
        : await readHistory(clone, categories, window, period.now);
    return {
      rows: mergedOf(pulls).map((pr) => {
        const mine = pr.commits.filter(({ merge }) => !merge);
        return {
          merged: pr.merged,
          commits: mine.length,
          after: mine.filter(({ at }) => at !== null && at > pr.created).length,
          add: linesBy(pr, 'additions'),
          del: linesBy(pr, 'deletions'),
        };
      }),
      commits: [...own.values()].filter((at) => at !== null),
      names: categoryNames(categories).filter((name) => isCounted(name, categories)),
      fates: history?.fates ?? null,
      works: history?.works ?? [],
      shallow,
      window,
    };
  },
  panels({ rows, commits, names, fates: found, works, shallow, window }, { period }) {
    if (rows.length === 0) return [];
    const total = (of: 'add' | 'del', name: string): number =>
      sum(rows.map((row) => row[of][name] ?? 0));
    const span = window === DAY ? '24 時間' : '14 日';
    const after = (from: number, to: number): number =>
      rows.filter((row) => row.after >= from && row.after <= to).length;
    const panels: Panel[] = [
      {
        type: 'stat',
        label: 'PR 1 本のコミット',
        value: mid(rows.map((row) => row.commits)),
        unit: '個',
        hint: '中央値。取りこみのマージは除く',
      },
      {
        type: 'stat',
        label: '開いた後にコミットを足した PR',
        value: percent(rows.filter((row) => row.after > 0).length, rows.length),
        unit: '%',
        hint: 'やり直しの目安。早めに PR を開いて続きを足す進め方でも増える',
      },
    ];
    if (found !== null) {
      const [added, rewritten] = [
        sum(found.map((f) => f.added)),
        sum(found.map((f) => f.rewritten)),
      ];
      panels.push({
        type: 'stat',
        label: `${span}以内に書き直された行`,
        value: percent(rewritten, added),
        unit: '%',
        hint: `入った ${added.toLocaleString('ja-JP')} 行のうち。消した行と、書き換えた行。ファイルの中で動かした行も入る`,
      });
    }
    if (works.some(({ fresh, young, old }) => fresh + young + old > 0))
      panels.push(breakdown(works, span, period));
    panels.push(
      {
        type: 'table',
        title: '種類ごとの行（入った PR の合計）',
        head: [
          '種類',
          '足した行',
          '消した行',
          ...(found === null ? [] : [`${span}以内に書き直された（%）`]),
        ],
        rows: names.map((name) => {
          const fate = found?.find(({ category }) => category === name);
          const share = fate === undefined ? null : percent(fate.rewritten, fate.added);
          return [name, total('add', name), total('del', name), ...(found === null ? [] : [share])];
        }),
      },
      {
        type: 'table',
        title: '開いた後に足したコミット',
        head: ['足した数', 'PR'],
        rows: [
          ['0', after(0, 0)],
          ['1', after(1, 1)],
          ['2', after(2, 2)],
          ['3 以上', after(3, Infinity)],
        ],
      },
      {
        type: 'bars',
        title: `${period.bucketLabel}ごとの、足した行`,
        unit: '行',
        points: totals(
          rows.map((r) => [r.merged, linesOf(r, 'add')]),
          period,
        ),
      },
      {
        type: 'bars',
        title: `${period.bucketLabel}ごとの、消した行`,
        unit: '行',
        points: totals(
          rows.map((r) => [r.merged, linesOf(r, 'del')]),
          period,
        ),
      },
      {
        type: 'bars',
        title: `${period.bucketLabel}ごとのコミット`,
        unit: '個',
        points: totals(
          commits.map((at) => [at, 1]),
          period,
        ),
      },
    );
    if (shallow)
      panels.push({
        type: 'text',
        text: `手元のクローンに履歴が全部は無いので、${span}以内に書き直された行は数えていない。GitHub Actions なら、checkout に fetch-depth: 0 を付ける。`,
      });
    return panels;
  },
  overview: (all) => {
    if (rowsIn(all.map(({ data }) => data)).length === 0) return [];
    return [
      perRepo(
        '全期間',
        ['コミット', '足した行', '消した行', 'PR 1 本のコミット（中央値）'],
        all,
        (data) => [
          data.reduce((n, d) => n + d.commits.length, 0),
          totalOf(rowsIn(data), 'add'),
          totalOf(rowsIn(data), 'del'),
          [mid(rowsIn(data).map((row) => row.commits)), rowsIn(data).length],
        ],
      ),
    ];
  },
});
