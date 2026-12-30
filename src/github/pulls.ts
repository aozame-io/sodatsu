/** PR に、分け方（種類・重さ・人か AI か）を付ける。分け方を変えても、データは取り直さない。 */
import type { CommitData, FileData, PullData } from '../data/types.ts';
import {
  aiNames,
  type Category,
  categoryOf,
  type Investment,
  isCounted,
  itemsOf,
  type Kind,
  sortOf,
  TESTS,
  type Weight,
  weightOf,
} from '../rules.ts';

type ChangedFile = Pick<FileData, 'name' | 'additions' | 'deletions'>;
export type PullCommit = Pick<CommitData, 'sha' | 'merge' | 'message'> & { at: number | null };

/**
 * だれがマージしたか。AI は人のアカウントでもマージするので、アカウントの種類だけでは人とは言えない。
 * person（人）は、ラベルで決めているときだけ。account は人のアカウント、unknown は GitHub に記録が無いもの
 */
export type MergedAs = 'person' | 'agent' | 'account' | 'unknown';
function mergedAs(
  { labels, mergedBy }: Pick<PullData, 'labels' | 'mergedBy'>,
  label: string | undefined,
): MergedAs {
  if (label !== undefined) return labels.includes(label) ? 'person' : 'agent';
  if (mergedBy === null) return 'unknown';
  return mergedBy.bot ? 'agent' : 'account';
}

export type Pull = {
  number: number;
  title: string;
  body: string;
  /** PR を出したアカウント。AI が人のアカウントで出したものは、人になる */
  author: { login: string; bot: boolean };
  labels: string[];
  /** 機能か直しか。設定にも、題名とラベルにも手がかりが無ければ null */
  kind: Kind | null;
  /** 機能、不具合の直し、ドキュメントなど */
  viewpoint: string;
  /** 本文の「変更内容」の箇条書きの数 */
  items: number;
  state: 'merged' | 'open' | 'closed';
  mergedAs: MergedAs;
  /** 出したブランチの名前。使い回されるので、これだけでは PR を決められない */
  branch: string;
  /** そのブランチがあるリポジトリ。消えたフォークなら null */
  headRepo: string | null;
  /** 入れる先のブランチ。ほかの PR の上に積んでいれば、その PR のブランチ */
  base: string;
  created: number;
  /** 閉じた（マージも含む）時刻 */
  closed: number | null;
  merged: number | null;
  mergeSha: string;
  firstCommit: number | null;
  shas: string[];
  /** 古い順 */
  commits: PullCommit[];
  /** ボットが出したか、コミットの Co-authored-by に AI の名前がある */
  ai: boolean;
  files: ChangedFile[];
  /** 重さに数えるファイルと行（生成物などを除く） */
  netFiles: number;
  netAdditions: number;
  netDeletions: number;
  weight: Weight;
  /** テストのファイルも変えたか */
  tests: boolean;
};

export type PullRules = {
  humanMergeLabel: string | undefined;
  categories: readonly Category[];
  investments: readonly Investment[];
};

export function toPull(
  pull: PullData,
  { categories, humanMergeLabel, investments }: PullRules,
): Pull {
  const { number, title, body, labels, files, author } = pull;
  const net = files.filter(
    (f) => isCounted(categoryOf(f.name, categories), categories) && f.additions + f.deletions > 0,
  );
  const netAdditions = net.reduce((s, f) => s + f.additions, 0);
  const netDeletions = net.reduce((s, f) => s + f.deletions, 0);
  const dates = pull.commits.flatMap(({ authoredAt }) => authoredAt ?? []);
  return {
    number,
    title,
    body,
    author,
    labels,
    ...sortOf(pull, investments),
    items: itemsOf(body),
    state: pull.state,
    mergedAs: mergedAs(pull, humanMergeLabel),
    branch: pull.headBranch,
    headRepo: pull.headRepo,
    base: pull.baseBranch,
    created: pull.createdAt,
    closed: pull.closedAt,
    merged: pull.mergedAt,
    mergeSha: pull.mergeSha,
    // コミットの日付が PR より後のこと（書き直し）があるので、PR を開いた時刻で止める
    firstCommit: dates.length === 0 ? null : Math.min(...dates, pull.createdAt),
    shas: pull.commits.map(({ sha }) => sha),
    commits: pull.commits.map(({ sha, merge, message, authoredAt }) => ({
      sha,
      at: authoredAt,
      merge,
      message,
    })),
    ai:
      author.bot ||
      pull.commits.some((c) => c.author?.bot === true || aiNames(c.message).length > 0),
    files,
    netFiles: net.length,
    netAdditions,
    netDeletions,
    weight: weightOf(net.length, netAdditions + netDeletions),
    tests: files.some((f) => categoryOf(f.name, categories) === TESTS),
  };
}
