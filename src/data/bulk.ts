/**
 * PR ごとの詳しいことを、GraphQL でまとめて読む。REST では 1 本につき 4 回かかるものが、20 本で 1 回になる。
 * 使えないときや、1 回で読み切れない大きな PR は、呼ぶ側が REST で読む。
 */
import { type Graph, pool } from '../github/client.ts';
import { type Json, list, num, rec, str, time } from '../json.ts';
import type { Account, CommitData, FileData, PullData, ReviewData } from './types.ts';

/** PR ごとに API を呼んで分かること。閉じた後は変わらない */
export type Detail = Pick<
  PullData,
  | 'mergedBy'
  | 'mergeable'
  | 'commitCount'
  | 'fileCount'
  | 'additions'
  | 'deletions'
  | 'commits'
  | 'files'
>;
/** reviews は、多すぎて読み切れなければ null */
export type Bulk = { number: number; detail: Detail; reviews: ReviewData[] | null };

/** 1 回に頼む PR の数。多いと、GitHub が時間切れで断る */
const EACH = 20;
/** 続けてこの数だけ断られたら、使えないとみなす */
const TOLERATED = 3;

const FIELDS = `fragment F on PullRequest {
  number additions deletions changedFiles
  mergedBy { login __typename }
  commits(first: 100) { totalCount nodes { commit {
    oid message authoredDate committedDate parents { totalCount }
    author { name email user { login } }
  } } }
  files(first: 100) { totalCount nodes { path additions deletions changeType } }
  reviews(first: 100) { totalCount nodes { databaseId state submittedAt commit { oid } author { login __typename } } }
}`;

/** REST と同じ名前にする。GraphQL は、ボットの名前から [bot] を落とす */
function accountOf(actor: unknown): Account {
  const [login, bot] = [str(rec(actor), 'login'), str(rec(actor), '__typename') === 'Bot'];
  return { login: bot && !login.endsWith('[bot]') ? `${login}[bot]` : login, bot };
}

/** GraphQL は、ボットのコミットを、誰とも結ばないか、人とする。REST は、このメールアドレスで結んでいる */
function committerOf(author: Json): Account | null {
  const bot = /^(?:\d+\+)?([^@]+\[bot\])@users\.noreply\.github\.com$/iu.exec(
    str(author, 'email'),
  )?.[1];
  const login = bot ?? str(rec(author['user']), 'login');
  return login === '' ? null : { login, bot: login.endsWith('[bot]') };
}

const STATUS: Readonly<Record<string, string>> = { DELETED: 'removed' };

const nodes = (from: Json): Json[] => list(from['nodes']);
const whole = (from: Json): boolean => nodes(from).length === num(from, 'totalCount');
function bulkOf(row: Json): Bulk | null {
  const [commits, files, reviews] = [rec(row['commits']), rec(row['files']), rec(row['reviews'])];
  const number = num(row, 'number');
  // 大きな PR と、GitHub がファイルを数え直せなくなった古い PR
  if (!whole(commits) || !whole(files) || num(row, 'changedFiles') !== num(files, 'totalCount'))
    return null;
  return {
    number,
    detail: {
      mergedBy: row['mergedBy'] === null ? null : accountOf(row['mergedBy']),
      mergeable: null,
      commitCount: num(commits, 'totalCount'),
      fileCount: num(row, 'changedFiles'),
      additions: num(row, 'additions'),
      deletions: num(row, 'deletions'),
      commits: nodes(commits).map((node): CommitData => {
        const commit = rec(node['commit']);
        const author = rec(commit['author']);
        return {
          sha: str(commit, 'oid'),
          author: committerOf(author),
          authorName: str(author, 'name'),
          authoredAt: time(commit, 'authoredDate'),
          committedAt: time(commit, 'committedDate'),
          merge: num(rec(commit['parents']), 'totalCount') > 1,
          message: str(commit, 'message'),
        };
      }),
      files: nodes(files).map((file): FileData => {
        const status = str(file, 'changeType');
        return {
          name: str(file, 'path'),
          status: STATUS[status] ?? status.toLowerCase(),
          additions: num(file, 'additions'),
          deletions: num(file, 'deletions'),
        };
      }),
    },
    reviews: whole(reviews)
      ? nodes(reviews).flatMap((review): ReviewData[] => {
          const submittedAt = time(review, 'submittedAt');
          if (submittedAt === null) return [];
          return [
            {
              id: num(review, 'databaseId'),
              number,
              author: accountOf(review['author']),
              state: str(review, 'state'),
              sha: str(rec(review['commit']), 'oid'),
              submittedAt,
            },
          ];
        })
      : null,
  };
}

/** 読めた PR だけを、読めた順に found に渡す。落ちない */
export async function bulk(
  graph: Graph,
  repo: string,
  numbers: readonly number[],
  found: (one: Bulk) => Promise<void>,
): Promise<void> {
  const [owner = '', name = ''] = repo.split('/');
  const groups = Array.from({ length: Math.ceil(numbers.length / EACH) }, (_, i) =>
    numbers.slice(i * EACH, (i + 1) * EACH),
  );
  let refused = 0;
  await pool(groups, 4, async (group) => {
    if (refused >= TOLERATED) return;
    const asked = group
      .map((number) => `p${number}: pullRequest(number: ${number}) { ...F }`)
      .join('\n');
    const query = `query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) {\n${asked}\n} }\n${FIELDS}`;
    const got = await graph(query, { owner, name }).then(
      (answer) => Object.values(rec(rec(rec(answer)['data'])['repository'])),
      () => [],
    );
    refused = got.length === 0 ? refused + 1 : 0;
    // oxlint-disable-next-line no-restricted-syntax -- 読めた順に 1 つずつ渡す
    for (const row of got) {
      const one = bulkOf(rec(row));
      // oxlint-disable-next-line no-await-in-loop -- 上と同じ
      if (one !== null && one.number > 0) await found(one);
    }
  });
}
