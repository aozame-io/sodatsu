/** PR の状態。開いている PR が、いま何を待っていて、どれだけ止まっているか。 */
import { GitPullRequestIcon } from '@najimu/icons/preact';

import { median, round1 } from '../math.ts';
import { definePlugin, type Panel } from '../plugin.ts';
import type { Weight } from '../rules.ts';
import { DAY, short } from '../time.ts';
import { closesOf } from './issues.ts';
import { lines, perRepo } from './shared.ts';
import { type Ci, ciOf, verdictOf, type Wait, waitOf, WAITS } from './waiting.ts';

/** これだけ何も起きていなければ、止まっているとみなす（日） */
const STILL = 7;
/** 表に並べる数 */
const TOP = 20;

export type OpenPull = {
  number: number;
  wait: Wait;
  ci: Ci;
  approved: boolean;
  created: number;
  /** 最後にコミットか、CI か、レビューか、コメントがあった時刻 */
  moved: number;
  lines: number;
  weight: Weight;
  /** 本文で閉じると書いた Issue の数 */
  closes: number;
};

const ageOf = (at: number, now: number): number => round1(Math.max(0, now - at) / DAY) ?? 0;

export const pulls = definePlugin<OpenPull[]>({
  name: 'pulls',
  title: 'PR の状態',
  icon: GitPullRequestIcon,
  group: 'レビューと PR',
  follows: 'all',
  lead: '開いている PR が、いま何を待っているか。2 つ以上あれば、先に片付けるものを 1 つだけ出す。CI は、最新のコミットで走った GitHub Actions だけを見る。',
  async collect({ repo }) {
    const all = await repo.pulls();
    const read = await repo.data.pulls();
    const data = new Map(read.map((pull) => [pull.number, pull]));
    const open = all.filter(({ state }) => state === 'open');
    if (open.length === 0) return [];
    const runs = await repo.pullRuns();
    const reviews = Map.groupBy(await repo.data.reviews(), ({ number }) => number);
    const comments = Map.groupBy(await repo.data.comments(), ({ number }) => number);
    return open.flatMap((pr): OpenPull[] => {
      const own = data.get(pr.number);
      if (own === undefined) return [];
      const said = reviews.get(pr.number) ?? [];
      const ci = ciOf(own.headSha, runs);
      const verdict = verdictOf(own, said);
      const stacked = open.some((other) => other !== pr && other.branch === pr.base);
      return [
        {
          number: pr.number,
          wait: waitOf({ pull: own, ci, stacked, ...verdict }),
          ci,
          approved: verdict.approved,
          created: pr.created,
          moved: [
            ...own.commits.flatMap(
              ({ committedAt, authoredAt }) => committedAt ?? authoredAt ?? [],
            ),
            ...runs.filter(({ sha }) => sha === own.headSha).map(({ start }) => start),
            ...said.map(({ submittedAt }) => submittedAt),
            ...(comments.get(pr.number) ?? []).map(({ createdAt }) => createdAt),
          ].reduce((a, b) => Math.max(a, b), pr.created),
          lines: lines(pr),
          weight: pr.weight,
          closes: closesOf(pr.body, repo.name).length,
        },
      ];
    });
  },
  panels(open, { period: { now, bucket, tz } }) {
    if (open.length === 0) return [];
    const still = open.filter(({ moved }) => now - moved >= STILL * DAY);
    const rows = open.toSorted((a, b) => a.moved - b.moved).slice(0, TOP);
    const panels: Panel[] = [
      {
        type: 'stat',
        label: '開いてからの長さ',
        value: round1(median(open.map(({ created }) => (now - created) / DAY))),
        unit: '日',
        hint: `開いている ${open.length} 本の中央値。いちばん長いものは ${Math.max(...open.map(({ created }) => ageOf(created, now)))}日`,
      },
      {
        type: 'stat',
        label: 'すぐマージできる PR',
        value: open.filter(({ wait }) => wait === 'マージできる').length,
        unit: '本',
        hint: '下書きでもコンフリクトでもなく、CI もレビューも待っていないもの',
      },
      {
        type: 'stat',
        label: '止まっている PR',
        value: still.length,
        unit: '本',
        hint: `${STILL}日より長く、コミットも CI もレビューもコメントも無いもの`,
      },
      {
        type: 'bars',
        title: '開いている PR が、いま待っているもの',
        unit: '本',
        horizontal: true,
        points: WAITS.map((wait) => ({
          label: wait,
          value: open.filter((pull) => pull.wait === wait).length,
        })).filter(({ value }) => value > 0),
      },
      {
        type: 'table',
        title:
          open.length > TOP
            ? `開いている PR（長く動いていない順に ${TOP} 本）`
            : '開いている PR（長く動いていない順）',
        head: ['PR', '待っているもの', '開いてから（日）', '動いてから（日）', '行数'],
        rows: rows.map((pull) => [
          `#${pull.number}`,
          pull.wait,
          ageOf(pull.created, now),
          ageOf(pull.moved, now),
          pull.lines,
        ]),
      },
      {
        type: 'text',
        text: `${short(now, bucket === 'week' ? 'day' : 'hour', tz)}の時点の状態。その後に変わった分は入っていない。`,
      },
    ];
    return panels;
  },
  overview: (all) =>
    all.every(({ data }) => data.length === 0)
      ? []
      : [
          perRepo(
            'いま',
            [
              '開いている PR',
              'マージできる',
              'レビューを待っている',
              'CI が落ちている',
              'コンフリクト',
            ],
            all,
            (data) => {
              const open = data.flat();
              const count = (wanted: Wait): number =>
                open.filter(({ wait }) => wait === wanted).length;
              return [
                open.length,
                count('マージできる'),
                count('レビューを待っている'),
                count('CI が落ちている'),
                count('コンフリクト'),
              ];
            },
          ),
        ],
});
