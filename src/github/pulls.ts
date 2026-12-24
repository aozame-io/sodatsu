/** PR と、その中のコミット・変えたファイルを読む。閉じた PR は控えて、次からは読み直さない。 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { type Json, list, num, rec, str, time } from '../json.ts';
import {
  aiNames,
  type Category,
  categoryOf,
  isCounted,
  itemsOf,
  type Kind,
  kindOf,
  TESTS,
  viewpointOf,
  type Weight,
  weightOf,
} from '../rules.ts';
import { type Api, pages, pool } from './client.ts';

export type ChangedFile = { name: string; additions: number; deletions: number };

export type PullCommit = {
  sha: string;
  at: number | null;
  /** 親が 2 つ以上ある。既定ブランチを取りこんだものなど */
  merge: boolean;
  message: string;
};

/** PR ごとに API を呼んで分かること */
type Detail = {
  firstCommit: number | null;
  shas: string[];
  commits: PullCommit[];
  ai: boolean;
  /** マージしたのがボットか。ラベルで分けるときは読まないので null */
  mergedByBot: boolean | null;
  files: ChangedFile[];
};

export type Pull = {
  number: number;
  title: string;
  body: string;
  /** PR を出したアカウント。AI が人のアカウントで出したものは、人になる */
  author: { login: string; bot: boolean };
  labels: string[];
  kind: Kind;
  /** 機能、不具合の直し、ドキュメントなど */
  viewpoint: string;
  /** 本文の「変更内容」の箇条書きの数 */
  items: number;
  state: 'merged' | 'open' | 'closed';
  /** 人がマージした（ラベルを決めてあれば、人がマージすると決めている）PR か */
  byHuman: boolean;
  /** 出したブランチの名前。使い回されるので、これだけでは PR を決められない */
  branch: string;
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

export type PullOptions = {
  humanMergeLabel: string | undefined;
  categories: readonly Category[];
  since: number | null;
  max: number;
  /** 控えのフォルダ */
  cache: string;
};

const CACHE_VERSION = 2;
type Cached = Detail & { version: number; closed: string };

async function fromCache(file: string, pull: Json, needMerger: boolean): Promise<Detail | null> {
  try {
    const cached = JSON.parse(await readFile(file, 'utf8')) as Cached;
    // 開き直して、また閉じた PR は読み直す
    if (cached.version !== CACHE_VERSION || cached.closed !== str(pull, 'closed_at')) return null;
    return needMerger && cached.mergedByBot === null ? null : cached;
  } catch {
    return null;
  }
}

async function readDetail(api: Api, base: string, pull: Json, o: PullOptions): Promise<Detail> {
  const number = num(pull, 'number');
  const file = join(o.cache, `pr-${number}.json`);
  const closed = str(pull, 'state') === 'closed';
  const needMerger = o.humanMergeLabel === undefined && time(pull, 'merged_at') !== null;
  const cached = closed ? await fromCache(file, pull, needMerger) : null;
  if (cached !== null) return cached;

  const [commits, files, single] = await Promise.all([
    pages(api, `${base}/pulls/${number}/commits`, 3),
    pages(api, `${base}/pulls/${number}/files`, 30),
    needMerger ? api(`${base}/pulls/${number}`) : null,
  ]);
  const own = commits.map((commit) => ({
    sha: str(commit, 'sha'),
    at: time(rec(rec(commit['commit'])['author']), 'date'),
    merge: list(commit['parents']).length > 1,
    message: str(rec(commit['commit']), 'message'),
  }));
  const dates = own.flatMap(({ at }) => (at === null ? [] : [at]));
  const isBot = (user: unknown): boolean => str(rec(user), 'type') === 'Bot';
  const detail: Detail = {
    firstCommit: dates.length > 0 ? Math.min(...dates) : null,
    shas: own.map(({ sha }) => sha),
    commits: own,
    ai:
      isBot(pull['user']) ||
      commits.some(
        (commit) =>
          isBot(commit['author']) ||
          aiNames(str(rec(commit['commit']), 'message')).length > 0,
      ),
    mergedByBot: single === null ? null : isBot(rec(single)['merged_by']),
    files: files.map((f) => ({
      name: str(f, 'filename'),
      additions: num(f, 'additions'),
      deletions: num(f, 'deletions'),
    })),
  };
  if (closed) {
    const row: Cached = { version: CACHE_VERSION, closed: str(pull, 'closed_at'), ...detail };
    await writeFile(file, JSON.stringify(row));
  }
  return detail;
}

function toPull(pull: Json, detail: Detail, { categories, humanMergeLabel }: PullOptions): Pull {
  const created = time(pull, 'created_at') ?? 0;
  const merged = time(pull, 'merged_at');
  const title = str(pull, 'title');
  const body = str(pull, 'body');
  const labels = list(pull['labels']).map((label) => str(label, 'name'));
  const net = detail.files.filter(
    (f) => isCounted(categoryOf(f.name, categories), categories) && f.additions + f.deletions > 0,
  );
  const netAdditions = net.reduce((s, f) => s + f.additions, 0);
  const netDeletions = net.reduce((s, f) => s + f.deletions, 0);
  const open = str(pull, 'state') === 'open' ? 'open' : 'closed';
  return {
    number: num(pull, 'number'),
    title,
    body,
    author: {
      login: str(rec(pull['user']), 'login'),
      bot: str(rec(pull['user']), 'type') === 'Bot',
    },
    labels,
    kind: kindOf(title, labels),
    viewpoint: viewpointOf(title),
    items: itemsOf(body),
    state: merged === null ? open : 'merged',
    byHuman:
      humanMergeLabel === undefined ? detail.mergedByBot === false : labels.includes(humanMergeLabel),
    branch: str(rec(pull['head']), 'ref'),
    base: str(rec(pull['base']), 'ref'),
    created,
    closed: time(pull, 'closed_at'),
    merged,
    mergeSha: str(pull, 'merge_commit_sha'),
    // コミットの日付が PR より後のこと（書き直し）があるので、PR を開いた時刻で止める
    firstCommit: detail.firstCommit === null ? null : Math.min(detail.firstCommit, created),
    shas: detail.shas,
    commits: detail.commits,
    ai: detail.ai,
    files: detail.files,
    netFiles: net.length,
    netAdditions,
    netDeletions,
    weight: weightOf(net.length, netAdditions + netDeletions),
    tests: detail.files.some((f) => categoryOf(f.name, categories) === TESTS),
  };
}

/** PR を番号の順に。上限を越えた分は、古い方から読まない */
export async function readPulls(
  api: Api,
  base: string,
  options: PullOptions,
): Promise<{ pulls: Pull[]; cut: boolean }> {
  await mkdir(options.cache, { recursive: true });
  const found: Json[] = [];
  let cut = false;
  for (let page = 1; ; page += 1) {
    const path = `${base}/pulls?state=all&sort=created&direction=desc&per_page=100&page=${page}`;
    const rows = list(await api(path));
    const kept = rows.filter((row) => (time(row, 'created_at') ?? 0) >= (options.since ?? 0));
    found.push(...kept);
    cut = found.length > options.max;
    if (cut || rows.length < 100 || kept.length < rows.length) break;
  }
  const pulls = await pool(found.slice(0, options.max), 8, async (row) =>
    toPull(row, await readDetail(api, base, row, options), options),
  );
  return { pulls: pulls.toSorted((a, b) => a.number - b.number), cut };
}
