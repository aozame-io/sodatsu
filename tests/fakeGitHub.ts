/** 試験で使う、にせの GitHub。答えの形は REST に合わせる。 */
import type { Api } from '../src/github/client.ts';

const HOUR = 3_600_000;
export const NOW = Date.parse('2026-06-10T00:00:00Z');
export const ago = (hours: number): string => new Date(NOW - hours * HOUR).toISOString();

export type FakePull = {
  title: string;
  /** 何時間前に開き、何時間前にマージしたか */
  opened: number;
  merged?: number;
  body?: string;
  labels?: string[];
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
};
export type FakeRepo = {
  private?: boolean;
  pulls?: FakePull[];
  releases?: number[];
  issues?: { number: number; created: number }[];
};

export function fakeGitHub(repos: Record<string, FakeRepo>): { api: Api; calls: string[] } {
  const calls: string[] = [];
  const api: Api = async (path) => {
    calls.push(path);
    const url = new URL(path, 'https://api.github.com/');
    const [, , owner, name, ...rest] = url.pathname.split('/');
    const repo = repos[`${owner}/${name}`];
    if (repo === undefined) throw new Error(`gh api ${path}: HTTP 404`);
    const pulls = (repo.pulls ?? []).map((pull, i) => ({ ...pull, number: i + 1 }));
    const sha = (n: number): string => `${name}-head-${n}`;
    const at = rest.join('/');
    const one = /^pulls\/(\d+)(?:\/(\w+))?$/.exec(at);
    if (one !== null) {
      const pull = pulls[Number(one[1]) - 1]!;
      if (one[2] === 'files')
        return pull.files ?? [{ filename: 'src/a.ts', additions: 10, deletions: 0 }];
      if (one[2] === 'commits')
        return [
          {
            sha: sha(pull.number),
            commit: { message: pull.message ?? '直す', author: { date: ago(pull.opened + 1) } },
          },
        ];
      return { merged_by: { login: 'someone', type: 'User' } };
    }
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
      return pulls
        .map((p) => ({
          number: p.number,
          title: p.title,
          body: p.body ?? '',
          head: { ref: 'work' },
          labels: (p.labels ?? []).map((label) => ({ name: label })),
          state: p.merged === undefined ? 'open' : 'closed',
          user: { login: p.author ?? 'someone', type: 'User' },
          created_at: ago(p.opened),
          closed_at: p.merged === undefined ? null : ago(p.merged),
          merged_at: p.merged === undefined ? null : ago(p.merged),
          merge_commit_sha: `${name}-merge-${p.number}`,
        }))
        .toReversed();
    if (at === 'pulls/comments') return [];
    if (at === 'actions/runs') {
      const push = url.searchParams.get('event') === 'push';
      const runs = pulls.flatMap((p) =>
        push
          ? p.main === undefined
            ? []
            : [
                {
                  head_sha: `${name}-merge-${p.number}`,
                  at: p.merged ?? 0,
                  conclusion: p.main,
                  id: 1000 + p.number,
                  minutes: undefined,
                  rerun: undefined,
                },
              ]
          : (p.ci ?? ['success' as const]).map((conclusion) => ({
              head_sha: sha(p.number),
              at: p.opened,
              conclusion,
              id: p.number,
              minutes: p.minutes,
              rerun: p.rerun,
            })),
      );
      return {
        workflow_runs: runs.map((run) => ({
          id: run.id,
          name: 'CI',
          run_attempt: run.rerun === true ? 2 : 1,
          head_sha: run.head_sha,
          // どの PR も同じ名前のブランチから出ている
          head_branch: 'work',
          created_at: ago(run.at),
          updated_at: ago(run.at - (run.minutes ?? 6) / 60),
          conclusion: run.conclusion,
        })),
      };
    }
    const jobs = /^actions\/runs\/(\d+)\/jobs$/.exec(at);
    if (jobs !== null) {
      // 用意に 1 分、そのあと、空きを 30 秒待ってから試験。最後の 30 秒は後片付け
      const pull = pulls[Number(jobs[1]) - 1]!;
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
    if (at === 'commits')
      return pulls.map((p) => ({ commit: { message: p.message ?? '直す' } }));
    throw new Error(`にせの GitHub に無い: ${path}`);
  };
  return { api, calls };
}
