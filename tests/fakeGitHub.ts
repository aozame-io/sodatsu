/** 試験で使う、にせの GitHub。答えの形は REST に合わせる。 */
import type { Api } from '../src/github/client.ts';
import { must } from './must.ts';

const HOUR = 3_600_000;
/** 同じ PR の 2 回目の CI の id は、これだけ離す */
const SECOND = 1_000_000;
export const NOW = Date.parse('2026-06-10T00:00:00Z');
export const ago = (hours: number): string => new Date(NOW - hours * HOUR).toISOString();

export type FakePull = {
  title: string;
  /** 何時間前に開き、何時間前にマージしたか */
  opened: number;
  merged?: number;
  body?: string;
  draft?: boolean;
  labels?: string[];
  /** ブランチの名前。省くと work。CI の回は work のまま */
  branch?: string;
  /** マージしたアカウントの種類。null は記録が無い。省くと User */
  mergedBy?: 'User' | 'Bot' | null;
  /** 出した人。省くと someone */
  author?: string;
  files?: { filename: string; additions: number; deletions: number }[];
  message?: string;
  /** PR の CI の結果。古い順 */
  ci?: ('success' | 'failure')[];
  main?: 'success' | 'failure';
  /** PR の CI の時間（分）。既定は 6。やり直した回なら rerun */
  minutes?: number;
  rerun?: boolean;
  /** コミットごとの、変えたファイル。null は、既定ブランチを取りこんだもの */
  commits?: (string[] | null)[];
  /** PR の CI を 1 回ずつ書く。書くと ci は使わない */
  tries?: FakeTry[];
  /** 開いている PR の、マージできるか。`dirty`、`blocked` など。省くと分からない */
  mergeable?: string;
  /** 一覧の行に足すもの。`requested_reviewers` など */
  more?: Record<string, unknown>;
};
/** first は、やり直す前の 1 回目の結果。書くと、2 回目の回になる */
export type FakeTry = {
  commit: number;
  conclusion: 'success' | 'failure';
  first?: 'failure' | 'cancelled';
  /** 落ちた手順 */
  step?: string;
  workflow?: string;
  /** かかった分。既定は 6 */
  minutes?: number;
};
export type FakeRepo = {
  private?: boolean;
  pulls?: FakePull[];
  releases?: number[];
  issues?: { number: number; created: number }[];
  /** 既定ブランチのファイル。GitHub の git/trees の行 */
  tree?: object[];
  /** 中身の名前（sha）ごとの、ファイルの中身 */
  blobs?: Record<string, string>;
  /** CI の成果物。新しい順 */
  artifacts?: object[];
  /** ほかの一覧の答えを、そのまま書く。`labels`、`issues/events`、`pulls/1/reviews` など */
  more?: Record<string, object[]>;
};

export function fakeGitHub(repos: Record<string, FakeRepo>): { api: Api; calls: string[] } {
  const calls: string[] = [];
  const paged = <T>(rows: T[], url: URL): T[] => {
    const page = Number(url.searchParams.get('page') ?? 1);
    return rows.slice((page - 1) * 100, page * 100);
  };
  const api: Api = async (path) => {
    calls.push(path);
    const url = new URL(path, 'https://api.github.com/');
    const [owner = '', name = '', ...rest] = url.pathname.split('/').slice(2);
    const repo = repos[`${owner}/${name}`];
    if (repo === undefined) throw new Error(`gh api ${path}: HTTP 404`);
    const pulls = (repo.pulls ?? []).map((pull, i) => ({ ...pull, number: i + 1 }));
    const sha = (n: number, commit = 0): string =>
      `${name}-head-${n}${commit === 0 ? '' : `-${commit}`}`;
    /** tries の回。30 分ごとに始まり、6 分で終わる */
    const tries = pulls.flatMap((p) =>
      (p.tries ?? []).map((one, i) => ({
        ...one,
        id: 10_000 + p.number * 100 + i,
        head_sha: sha(p.number, one.commit),
        at: p.opened - i / 2,
        rerun: one.first !== undefined,
        minutes: one.minutes,
      })),
    );
    const at = rest.join('/');
    const more = repo.more?.[at];
    if (more !== undefined) return paged(more, url);
    if (/^pulls\/\d+\/reviews$/u.test(at)) return [];
    const one = /^pulls\/(\d+)(?:\/(\w+))?$/u.exec(at);
    if (one !== null) {
      const pull = must(pulls[Number(one[1]) - 1]);
      if (one[2] === 'files')
        return pull.files ?? [{ filename: 'src/a.ts', additions: 10, deletions: 0 }];
      if (one[2] === 'commits' && pull.commits !== undefined)
        return pull.commits.map((files, i) => ({
          sha: sha(pull.number, i),
          parents: files === null ? [{}, {}] : [{}],
          commit: { message: '直す', author: { date: ago(pull.opened + 1) } },
        }));
      if (one[2] === 'commits')
        return [
          {
            sha: sha(pull.number),
            commit: { message: pull.message ?? '直す', author: { date: ago(pull.opened + 1) } },
          },
        ];
      return {
        merged_by:
          pull.mergedBy === null ? null : { login: 'someone', type: pull.mergedBy ?? 'User' },
        commits: pull.commits?.length ?? 1,
        mergeable_state: pull.mergeable ?? 'unknown',
      };
    }
    if (at === 'branches') return [];
    if (at === 'git/trees/main') return { tree: repo.tree ?? [] };
    const blob = /^git\/blobs\/(.+)$/u.exec(at)?.[1];
    if (blob !== undefined) return { content: btoa(repo.blobs?.[blob] ?? '') };
    if (at === 'actions/artifacts')
      return {
        total_count: repo.artifacts?.length ?? 0,
        artifacts: paged(repo.artifacts ?? [], url),
      };
    if (at === '')
      return {
        private: repo.private ?? false,
        default_branch: 'main',
        owner: { login: owner },
        created_at: ago(1000),
        stargazers_count: 3,
        forks_count: 1,
      };
    if (at === 'pulls')
      return paged(
        pulls
          .map((p) => ({
            number: p.number,
            title: p.title,
            draft: p.draft ?? false,
            body: p.body ?? '',
            head: { ref: p.branch ?? 'work', sha: sha(p.number, (p.commits?.length ?? 1) - 1) },
            labels: (p.labels ?? []).map((label) => ({ name: label })),
            state: p.merged === undefined ? 'open' : 'closed',
            user: { login: p.author ?? 'someone', type: 'User' },
            created_at: ago(p.opened),
            closed_at: p.merged === undefined ? null : ago(p.merged),
            merged_at: p.merged === undefined ? null : ago(p.merged),
            merge_commit_sha: `${name}-merge-${p.number}`,
            ...p.more,
          }))
          .toReversed(),
        url,
      );
    if (
      [
        'pulls/comments',
        'issues/comments',
        'issues/events',
        'labels',
        'milestones',
        'tags',
        'deployments',
      ].includes(at)
    )
      return [];
    if (at === 'actions/runs') {
      const runs = pulls.flatMap((p) => [
        ...(p.main === undefined
          ? []
          : [
              {
                id: 1000 + p.number,
                event: 'push',
                // どの PR も同じ名前のブランチから出ている
                head_branch: 'main',
                head_sha: `${name}-merge-${p.number}`,
                at: p.merged ?? 0,
                conclusion: p.main,
              },
            ]),
        ...(p.ci ?? (p.tries === undefined ? ['success' as const] : [])).map((conclusion, i) => ({
          id: p.number + i * SECOND,
          event: 'pull_request',
          head_branch: 'work',
          head_sha: sha(p.number),
          at: p.opened,
          conclusion,
          minutes: p.minutes,
          rerun: p.rerun,
        })),
      ]);
      const every = [
        ...runs.map((run) => ({
          minutes: undefined,
          rerun: undefined,
          workflow: undefined,
          ...run,
        })),
        ...tries.map((run) => ({
          workflow: undefined,
          ...run,
          event: 'pull_request',
          head_branch: 'work',
        })),
      ].toSorted((a, b) => a.at - b.at);
      return {
        total_count: every.length,
        workflow_runs: paged(every, url).map((run) => ({
          id: run.id,
          name: run.workflow ?? 'CI',
          path: '.github/workflows/ci.yml',
          event: run.event,
          run_attempt: run.rerun === true ? 2 : 1,
          head_sha: run.head_sha,
          head_branch: run.head_branch,
          created_at: ago(run.at),
          updated_at: ago(run.at - (run.minutes ?? 6) / 60),
          conclusion: run.conclusion,
        })),
      };
    }
    const commit = /^commits\/(.+)$/u.exec(at)?.[1];
    if (commit !== undefined) {
      const files = pulls.flatMap((p) =>
        (p.commits ?? []).filter((_, i) => sha(p.number, i) === commit),
      )[0];
      return {
        sha: commit,
        commit: { committer: { date: ago(commit.startsWith('old') ? 400 : 5) } },
        files: (files ?? []).map((filename) => ({ filename })),
      };
    }
    const attempt = /^actions\/runs\/(\d+)\/(?:attempts\/\d+\/)?(jobs|attempts\/1)$/u.exec(at);
    const tried = tries.find(({ id }) => id === Number(attempt?.[1]));
    if (attempt?.[2] === 'attempts/1')
      return { conclusion: tried?.first ?? 'failure', updated_at: ago((tried?.at ?? 0) - 0.1) };
    if (attempt !== null && tried !== undefined) {
      const failed = (tried.first ?? tried.conclusion) === 'failure';
      const [start, end] = [ago(tried.at), ago(tried.at - (tried.minutes ?? 6) / 60)];
      const job = (label: string, conclusion: string, step: string) => ({
        name: label,
        created_at: start,
        started_at: start,
        completed_at: end,
        conclusion,
        steps: [
          { name: '用意', conclusion: 'success' },
          { name: step, conclusion },
        ],
      });
      return {
        jobs: [
          job('用意', 'success', '入れる'),
          job('試験', failed ? 'failure' : 'success', tried.step ?? '試験'),
        ],
      };
    }
    const jobs = /^actions\/runs\/(\d+)\/jobs$/u.exec(at.replace(/\/attempts\/\d+/u, ''));
    if (jobs !== null) {
      // 用意に 1 分、そのあと、空きを 30 秒待ってから試験。最後の 30 秒は後片付け
      const pull = must(pulls[(Number(jobs[1]) % SECOND) - 1]);
      const end = pull.opened - (pull.minutes ?? 6) / 60;
      const job = (label: string, queued: number, start: number, done: number) => ({
        name: label,
        created_at: ago(queued),
        started_at: ago(start),
        completed_at: ago(done),
        conclusion: 'success',
      });
      const ready = pull.opened - 1 / 60;
      return {
        jobs: [
          job('用意', pull.opened, pull.opened, ready),
          job('試験', ready, ready - 0.5 / 60, end + 0.5 / 60),
          { ...job('飛ばした', ready, ready, ready), conclusion: 'skipped' },
        ],
      };
    }
    if (at === 'releases')
      return (repo.releases ?? []).map((h) => ({ published_at: ago(h), draft: false }));
    if (at === 'issues')
      return (repo.issues ?? []).map((issue) => ({
        number: issue.number,
        created_at: ago(issue.created),
        user: { login: 'someone' },
        author_association: 'NONE',
      }));
    if (at === 'commits') return pulls.map((p) => ({ commit: { message: p.message ?? '直す' } }));
    throw new Error(`にせの GitHub に無い: ${path}`);
  };
  return { api, calls };
}
