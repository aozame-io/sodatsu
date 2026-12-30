/** PR を出した人ごとの待ち。人の名前が出るので、公開のレポートには publish に書いたときだけ出す。 */
import { UserIcon } from '@najimu/icons/preact';

import { median, roundHours } from '../math.ts';
import { definePlugin } from '../plugin.ts';
import { HOUR } from '../time.ts';
import { originOf } from './aiWork.ts';
import { mergedOf, hoursCell } from './shared.ts';

type Author = {
  name: string;
  people: number;
  withAi: number;
  open: number;
  first: number[];
  merge: number[];
};
type Data = { authors: Author[]; bots: number };

export const authors = definePlugin<Data>({
  name: 'authors',
  title: 'PR を出した人ごとの待ち',
  icon: UserIcon,
  group: '人と AI',
  follows: 'all',
  lead: '人を比べる表ではない。並びは名前の順。誰の PR が長く待たされているかを見つけるためのもの。',
  async collect({ repo }) {
    const all = await repo.pulls();
    const mine = all.filter(({ author }) => !author.bot && author.login !== '');
    const names = [...new Set(mine.map(({ author }) => author.login))].toSorted();
    // 1 人なら、待ちの差は無い
    if (names.length < 2) return { authors: [], bots: 0 };
    const reviews = Map.groupBy(await repo.data.reviews(), ({ number }) => number);
    const firstReview = (pr: (typeof mine)[number]): number[] => {
      const at = (reviews.get(pr.number) ?? [])
        .filter(
          ({ author }) => author.login !== '' && !author.bot && author.login !== pr.author.login,
        )
        .map(({ submittedAt }) => submittedAt);
      return at.length === 0 ? [] : [(Math.min(...at) - pr.created) / HOUR];
    };
    return {
      authors: names.map((name) => {
        const own = mine.filter(({ author }) => author.login === name);
        const withAi = own.filter((pr) => originOf(pr).tools.length > 0).length;
        return {
          name,
          people: own.length - withAi,
          withAi,
          open: own.filter(({ state }) => state === 'open').length,
          first: own.flatMap(firstReview),
          merge: mergedOf(own).map((pr) => (pr.merged - pr.created) / HOUR),
        };
      }),
      bots: all.length - mine.length,
    };
  },
  panels({ authors: list, bots }) {
    if (list.length === 0) return [];
    return [
      {
        type: 'table',
        title: '出した人ごとの待ち（時間は中央値）',
        head: [
          '出した人',
          '人だけの PR',
          'AI と一緒の PR',
          '開いたまま',
          '最初のレビューまで',
          '入るまで',
        ],
        rows: list.map((a) => [
          a.name,
          a.people,
          a.withAi,
          a.open,
          hoursCell(roundHours(median(a.first))),
          hoursCell(roundHours(median(a.merge))),
        ]),
      },
      {
        type: 'text',
        text: `最初のレビューは、ほかの人が付けたもの。ボットが出した ${bots} 本は入っていない。`,
      },
    ];
  },
});
