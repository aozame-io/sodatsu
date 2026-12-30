/** 開いている PR が、いま何を待っているか。記録から分かることだけで、上から順に 1 つに決める。 */
import type { PullData, ReviewData } from '../data/types.ts';
import type { Run } from '../github/runs.ts';

/** 先に片付けないと進まない順。前のものに当たれば、後ろは見ない */
export const WAITS = [
  '下書き',
  'コンフリクト',
  'CI が落ちている',
  '直しを頼まれている',
  'ほかの PR を待っている',
  'CI を待っている',
  'レビューを待っている',
  '取りこみを待っている',
  'マージの条件を待っている',
  'マージできる',
  '分からない',
] as const;
export type Wait = (typeof WAITS)[number];

export type Ci = '通った' | '落ちた' | '動いている' | '無い';

/** 最新のコミットの CI。ワークフローごとに、最後の回だけを見る。runs は古い順 */
export function ciOf(headSha: string, runs: readonly Run[]): Ci {
  const last = new Map(
    runs
      .filter(({ sha }) => sha !== '' && sha === headSha)
      .map(({ workflow, conclusion }) => [workflow, conclusion]),
  );
  const found = new Set(last.values());
  if (found.has('failure')) return '落ちた';
  // フォークからの PR は、人が許すまで始まらない
  if (found.has('in_progress') || found.has('action_required')) return '動いている';
  return found.has('success') ? '通った' : '無い';
}

export type Verdict = {
  approved: boolean;
  /** 直しを頼まれ、その後にコミットが無い */
  sentBack: boolean;
  /** 直しを頼まれ、その後にコミットを足した。もう一度見てもらうのを待っている */
  again: boolean;
};
/** 人ごとの、最後の判定。コメントだけのレビューでは、前の判定は変わらない */
export function verdictOf(
  { author, headSha }: Pick<PullData, 'author' | 'headSha'>,
  reviews: readonly ReviewData[],
): Verdict {
  const last = new Map(
    reviews
      .filter(
        (review) =>
          review.author.login !== author.login &&
          ['APPROVED', 'CHANGES_REQUESTED', 'DISMISSED'].includes(review.state),
      )
      .toSorted((a, b) => a.submittedAt - b.submittedAt)
      .map((review) => [review.author.login, review]),
  );
  const states = [...last.values()];
  const asked = states.filter(({ state }) => state === 'CHANGES_REQUESTED');
  return {
    approved: asked.length === 0 && states.some(({ state }) => state === 'APPROVED'),
    sentBack: asked.some(({ sha }) => sha === headSha),
    again: asked.length > 0 && asked.every(({ sha }) => sha !== headSha),
  };
}

export type Signs = Verdict & {
  pull: Pick<PullData, 'draft' | 'mergeable' | 'requestedReviewers' | 'requestedTeams'>;
  ci: Ci;
  /** 入れる先が、ほかの開いている PR のブランチ */
  stacked: boolean;
};

export function waitOf({ pull, ci, stacked, approved, sentBack, again }: Signs): Wait {
  const { draft, mergeable, requestedReviewers, requestedTeams } = pull;
  const asking = requestedReviewers.length + requestedTeams.length > 0;
  if (draft) return '下書き';
  if (mergeable === 'dirty') return 'コンフリクト';
  if (ci === '落ちた') return 'CI が落ちている';
  if (sentBack) return '直しを頼まれている';
  if (stacked) return 'ほかの PR を待っている';
  if (ci === '動いている') return 'CI を待っている';
  if (again || (asking && !approved)) return 'レビューを待っている';
  if (mergeable === 'behind') return '取りこみを待っている';
  // 要る承認か検査が足りない。どちらかは、管理者の権限が無いと読めない
  if (mergeable === 'blocked') return 'マージの条件を待っている';
  return mergeable === null || mergeable === 'unknown' ? '分からない' : 'マージできる';
}
