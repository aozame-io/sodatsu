/** PR が、出てから入るまでの節目。サイクルタイムとレビューの指標が一緒に使う。 */
import type { CommentData, EventData, ReviewData } from '../data/types.ts';
import type { Pull } from '../github/pulls.ts';
import type { Repo } from '../github/repo.ts';
import type { Period } from '../period.ts';
import { elapsed, HOUR } from '../time.ts';

/** 2 つの時刻の間の長さ（時間）。働く時間が決めてあれば、その分だけ */
export type Hours = (from: number, to: number) => number;
export const hoursOf =
  (repo: Pick<Repo, 'options'>, { tz }: Pick<Period, 'tz'>): Hours =>
  (from, to) =>
    elapsed(from, to, tz, repo.options.workHours) / HOUR;

export type Facts = {
  pull: Pull;
  /** 最初のコミットか、PR を開いた時刻の早いほう */
  start: number;
  /** レビューできるようになった時刻。下書きで開いた PR は、下書きをやめた時刻 */
  ready: number;
  /** ほかの人が、入る前に付けたレビュー。古い順 */
  reviews: ReviewData[];
  /** ボットか AI のアカウントが、入る前にレビューしたか */
  byBot: boolean;
  /** ほかの人が、入る前に書いたコメントの数。行へのコメントも入る */
  comments: number;
  /** 出した人が、入る前に会話か行へ書いた時刻 */
  replies: number[];
};

/** 下書きで開いた PR は、下書きの出し入れの最初が「やめた」になる */
function readyAt(pull: Pull, events: readonly EventData[]): number {
  const moves = events
    .filter(({ event }) => event === 'ready_for_review' || event === 'convert_to_draft')
    .toSorted((a, b) => a.at - b.at);
  return moves[0]?.event === 'ready_for_review' ? moves[0].at : pull.created;
}

export function factsOf(
  pull: Pull,
  events: readonly EventData[],
  reviews: readonly ReviewData[],
  comments: readonly CommentData[],
): Facts {
  const end = pull.closed ?? Infinity;
  // 消えたアカウントは login が空になる。誰か分からないので、ほかの人とみなさない
  const other = ({ login, bot }: ReviewData['author']): boolean =>
    login !== '' && !bot && login !== pull.author.login;
  const before = reviews.filter(({ submittedAt }) => submittedAt <= end);
  const own = before
    .filter(({ author }) => other(author))
    .toSorted((a, b) => a.submittedAt - b.submittedAt);
  const said = comments.filter(({ createdAt }) => createdAt <= end);
  const ready = readyAt(pull, events);
  return {
    pull,
    start: pull.firstCommit ?? pull.created,
    // 下書きのうちにレビューが始まったら、そこから先はレビューの時間
    ready: Math.min(ready, own[0]?.submittedAt ?? Infinity, end),
    reviews: own,
    byBot: [...before, ...said.filter(({ kind }) => kind === 'review')].some(
      ({ author }) => author.bot && author.login !== pull.author.login,
    ),
    comments: said.filter(({ author }) => other(author)).length,
    replies: said
      .filter(({ author }) => author.login === pull.author.login)
      .map(({ createdAt }) => createdAt),
  };
}

const read = new WeakMap<Repo, Promise<Facts[]>>();
/** 同じリポジトリでは 1 回だけ組む */
export function facts(repo: Repo): Promise<Facts[]> {
  const got =
    read.get(repo) ??
    (async () => {
      const [pulls, all] = [await repo.pulls(), await repo.data.reviews()];
      const events = Map.groupBy(await repo.data.events(), ({ number }) => number);
      const reviews = Map.groupBy(all, ({ number }) => number);
      const comments = Map.groupBy(await repo.data.comments(), ({ number }) => number);
      return pulls.map((pull) =>
        factsOf(
          pull,
          events.get(pull.number) ?? [],
          reviews.get(pull.number) ?? [],
          comments.get(pull.number) ?? [],
        ),
      );
    })();
  read.set(repo, got);
  return got;
}
