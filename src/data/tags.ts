/** タグの一覧。REST は名前だけを名前の順で返すので、時刻も返る GraphQL で読み、使えなければ REST にする。 */
import type { Graph } from '../github/client.ts';
import { list, rec, str, time } from '../json.ts';

/** committedAt は、指すコミットの時刻。REST で読んだときと、コミットを指さないタグは null */
export type TagData = { name: string; sha: string; committedAt: number | null };

const PER_PAGE = 100;
const QUERY = `query($owner: String!, $name: String!, $after: String) {
  repository(owner: $owner, name: $name) {
    refs(refPrefix: "refs/tags/", first: ${PER_PAGE}, after: $after) {
      pageInfo { hasNextPage endCursor }
      nodes { name target { ...C ... on Tag { target { ...C } } } }
    }
  }
}
fragment C on Commit { oid committedDate }`;

async function viaGraph(graph: Graph, repo: string): Promise<TagData[]> {
  const [owner = '', name = ''] = repo.split('/');
  const all: TagData[] = [];
  let after: string | null = null;
  // oxlint-disable-next-line no-restricted-syntax -- 最後のページまで、続きを読む
  do {
    const given: Record<string, string> = { owner, name, ...(after === null ? {} : { after }) };
    // oxlint-disable-next-line no-await-in-loop -- 続きの場所は、前の答えに書いてある
    const answer = rec(await graph(QUERY, given));
    const refs = rec(rec(rec(answer['data'])['repository'])['refs']);
    if (!Array.isArray(refs['nodes'])) throw new Error('GraphQL でタグを読めない');
    all.push(
      ...list(refs['nodes']).map((node): TagData => {
        const target = rec(node['target']);
        // 注釈つきのタグは、もう 1 つ先がコミット
        const commit = 'oid' in target ? target : rec(target['target']);
        return {
          name: str(node, 'name'),
          sha: str(commit, 'oid'),
          committedAt: time(commit, 'committedDate'),
        };
      }),
    );
    const info = rec(refs['pageInfo']);
    after = info['hasNextPage'] === true ? str(info, 'endCursor') : null;
  } while (after !== null);
  return all;
}

/** 一覧は名前の順で、新しい順ではない。だから途中で切らずに読む */
async function viaRest(api: (path: string) => Promise<unknown>): Promise<TagData[]> {
  const all: TagData[] = [];
  // oxlint-disable-next-line no-restricted-syntax -- 短いページが来るまで、次のページを読む
  for (let page = 1; ; page += 1) {
    // oxlint-disable-next-line no-await-in-loop -- 上と同じ
    const got = list(await api(`tags?per_page=${PER_PAGE}&page=${page}`));
    all.push(
      ...got.map((row) => ({
        name: str(row, 'name'),
        sha: str(rec(row['commit']), 'sha'),
        committedAt: null,
      })),
    );
    if (got.length < PER_PAGE) return all;
  }
}

/** api の道は `repos/<owner>/<name>/` から後ろ */
export function readTags(
  repo: string,
  api: (path: string) => Promise<unknown>,
  graph?: Graph,
): Promise<TagData[]> {
  if (graph === undefined) return viaRest(api);
  return viaGraph(graph, repo).catch(() => viaRest(api));
}
