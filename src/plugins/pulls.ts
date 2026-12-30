/** PR の状態。開いている PR が、いま何を待っていて、どれだけ止まっているか。 */
import { GitPullRequestIcon } from '@najimu/icons/preact';

import type { Pull } from '../github/pulls.ts';
import { median } from '../math.ts';
import { definePlugin, type Panel } from '../plugin.ts';
import { DAY, short } from '../time.ts';
import { closesOf } from './issues.ts';
import { type OpenFact, type PullFact, pullTables } from './pullTables.ts';
import { lines, passes, perRepo, spanCell, spanStat } from './shared.ts';
import { ciOf, verdictOf, type Wait, waitOf, WAITS } from './waiting.ts';

/** これだけ何も起きていなければ、止まっているとみなす */
const STILL = 7;
/** 表に並べる数 */
const TOP = 20;

type Data = { all: PullFact[]; open: OpenFact[] };

export const pulls = definePlugin<Data>({
  name: 'pulls',
  title: 'PR の状態',
  icon: GitPullRequestIcon,
  group: 'レビューと PR',
  follows: 'all',
  lead: '開いている PR が、いま何を待っているか。2 つ以上あれば、先に片付けるものを 1 つだけ出す。CI は、最新のコミットで走った GitHub Actions だけを見る。',
  async collect({ repo }) {
    const every = await repo.pulls();
    if (every.length === 0) return { all: [], open: [] };
    const read = await repo.data.pulls();
    const [runs, pass] = [await repo.pullRuns(), await passes(repo)];
    const reviews = Map.groupBy(await repo.data.reviews(), ({ number }) => number);
    const comments = Map.groupBy(await repo.data.comments(), ({ number }) => number);
    const data = new Map(read.map((pull) => [pull.number, pull]));
    const waiting = every.filter(({ state }) => state === 'open');
    const factOf = (pull: Pull): PullFact => ({
      pull,
      url: `https://github.com/${repo.name}/pull/${pull.number}`,
      first: pass.get(pull.number) ?? null,
      reviewed: (reviews.get(pull.number) ?? []).some(
        ({ author: { login, bot } }) => !bot && login !== '' && login !== pull.author.login,
      ),
    });
    const open = waiting.flatMap((pull): OpenFact[] => {
      const own = data.get(pull.number);
      if (own === undefined) return [];
      const said = reviews.get(pull.number) ?? [];
      const ci = ciOf(own.headSha, runs);
      const verdict = verdictOf(own, said);
      const stacked = waiting.some((other) => other !== pull && other.branch === pull.base);
      const signs = [
        ...own.commits.flatMap(({ committedAt, authoredAt }) => committedAt ?? authoredAt ?? []),
        ...runs.filter(({ sha }) => sha === own.headSha).map(({ start }) => start),
        ...said.map(({ submittedAt }) => submittedAt),
        ...(comments.get(pull.number) ?? []).map(({ createdAt }) => createdAt),
      ];
      return [
        {
          ...factOf(pull),
          wait: waitOf({ pull: own, ci, stacked, ...verdict }),
          ci,
          approved: verdict.approved,
          moved: signs.reduce((a, b) => Math.max(a, b), pull.created),
          closes: closesOf(pull.body, repo.name).length,
        },
      ];
    });
    return { all: every.map(factOf), open };
  },
  panels({ open }, { period: { now, bucket, tz } }) {
    if (open.length === 0) return [];
    const still = open.filter(({ moved }) => now - moved >= STILL * DAY);
    const rows = open.toSorted((a, b) => a.moved - b.moved).slice(0, TOP);
    const panels: Panel[] = [
      {
        type: 'stat',
        label: '開いてからの長さ',
        ...spanStat(median(open.map(({ pull: { created } }) => now - created))),
        hint: `開いている ${open.length} 本の中央値。いちばん長いものは ${spanCell(Math.min(...open.map(({ pull: { created } }) => created)), now)}`,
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
          value: open.filter((one) => one.wait === wait).length,
        })).filter(({ value }) => value > 0),
      },
      {
        type: 'table',
        title:
          open.length > TOP
            ? `開いている PR（長く動いていない順に ${TOP} 本）`
            : '開いている PR（長く動いていない順）',
        head: ['PR', '待っているもの', '開いてから', '動いてから', '行数'],
        rows: rows.map(({ pull, wait, moved }) => [
          `#${pull.number}`,
          wait,
          spanCell(pull.created, now),
          spanCell(moved, now),
          lines(pull),
        ]),
      },
      {
        type: 'text',
        text: `${short(now, bucket === 'week' ? 'day' : 'hour', tz)}の時点の状態。その後に変わった分は入っていない。`,
      },
    ];
    return panels;
  },
  tables: ({ all, open }, { period: { now } }) =>
    all.length === 0 ? [] : pullTables(all, open, now),
  overview: (all) =>
    all.every(({ data }) => data.open.length === 0)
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
              const open = data.flatMap((one) => one.open);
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
