/**
 * いまの状況を GitHub から読む。GraphQL で、リポジトリ 10 個までを 1 回にまとめる。
 * REST だと答えが何 MB にもなり、無料の Worker で使える時間（1 回 10 ミリ秒）に収まらない。
 */
import { type Json, list, num, rec, str, time } from '../json.ts';
import { DAY } from '../time.ts';
import type { Check, LiveNow, LiveRepo } from './state.ts';

/** 1 回の問い合わせに入れるリポジトリの数 */
const EACH = 10;
const PATIENCE = 20_000;

/** 題名は、内側向けのときだけ頼む */
const fields = (titles: boolean): string => `fragment F on Repository {
  isPrivate
  defaultBranchRef { name target { ... on Commit { statusCheckRollup { state } } } }
  open: pullRequests(states: OPEN, first: 50, orderBy: { field: UPDATED_AT, direction: DESC }) {
    totalCount
    nodes { number ${titles ? 'title ' : ''}commits(last: 1) { nodes { commit { statusCheckRollup { state } } } } }
  }
  merged: pullRequests(states: MERGED, first: 100, orderBy: { field: UPDATED_AT, direction: DESC }) {
    nodes { mergedAt }
  }
  latestRelease { tagName publishedAt }
}`;

const CHECKS: Readonly<Record<string, Check>> = {
  SUCCESS: 'passing',
  FAILURE: 'failing',
  ERROR: 'failing',
  PENDING: 'running',
  EXPECTED: 'running',
};
const checkOf = (commit: unknown): Check =>
  CHECKS[str(rec(rec(commit)['statusCheckRollup']), 'state')] ?? 'none';

function nowOf(row: Json, titles: boolean, now: number): LiveNow {
  const [branch, open, release] = [
    rec(row['defaultBranchRef']),
    rec(row['open']),
    rec(row['latestRelease']),
  ];
  const pulls = list(open['nodes']).map((pull) => ({
    number: num(pull, 'number'),
    title: str(pull, 'title'),
    check: checkOf(rec(list(rec(pull['commits'])['nodes'])[0])['commit']),
  }));
  const count = (check: Check): number => pulls.filter((pull) => pull.check === check).length;
  const releasedAt = time(release, 'publishedAt');
  return {
    branch: str(branch, 'name'),
    main: checkOf(branch['target']),
    open: num(open, 'totalCount'),
    seen: pulls.length,
    running: count('running'),
    failing: count('failing'),
    merged: list(rec(row['merged'])['nodes']).filter(
      (pull) => (time(pull, 'mergedAt') ?? 0) > now - DAY,
    ).length,
    release: releasedAt === null ? null : { tag: str(release, 'tagName'), at: releasedAt },
    pulls: titles ? pulls : null,
  };
}

async function ask(
  repos: readonly string[],
  internal: boolean,
  token: string,
  now: number,
): Promise<LiveRepo[]> {
  const names = repos.map((repo) => repo.split('/'));
  const query = `query(${names.map((_, i) => `$o${i}: String!, $n${i}: String!`).join(', ')}) {
${names.map((_, i) => `r${i}: repository(owner: $o${i}, name: $n${i}) { ...F }`).join('\n')}
}
${fields(internal)}`;
  const variables = Object.fromEntries(
    names.flatMap(([owner, name], i) => [
      [`o${i}`, owner],
      [`n${i}`, name],
    ]),
  );
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'user-agent': 'sodatsu' },
    body: JSON.stringify({ query, variables }),
    signal: AbortSignal.timeout(PATIENCE),
  });
  if (!res.ok) throw new Error(`GitHub が HTTP ${res.status} を返した`);
  const { data } = rec(await res.json());
  // 1 つだけ読めないときは、そこが null になって、ほかは返る。全部だめなら data が無い
  if (typeof data !== 'object' || data === null) throw new Error('GitHub が問い合わせを断った');
  return repos.map((repo, i) => {
    const row = rec(data)[`r${i}`];
    // 公開向けに出した後で非公開に変わったリポジトリは、名前のほかは何も出さない。分からないときも、非公開とみなす
    const hidden = !internal && rec(row)['isPrivate'] !== false;
    if (typeof row !== 'object' || row === null || hidden) return { repo, now: null };
    return { repo, now: nowOf(rec(row), internal, now) };
  });
}

export async function readRepos(
  repos: readonly string[],
  { internal, token, now }: { internal: boolean; token: string; now: number },
): Promise<LiveRepo[]> {
  const groups = Array.from({ length: Math.ceil(repos.length / EACH) }, (_, i) =>
    repos.slice(i * EACH, (i + 1) * EACH),
  );
  const got = await Promise.all(groups.map((group) => ask(group, internal, token, now)));
  return got.flat();
}
