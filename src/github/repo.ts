/** プラグインに渡すリポジトリ。取ったデータ（data）に、設定の分け方を当てたもの。 */
import { join } from 'node:path';

import type { OutsideFiles } from '../data/outside.ts';
import { type Data, openData, type ResultsFrom } from '../data/read.ts';
import type { JobData, RunData } from '../data/types.ts';
import { type Category, categoryNames, categoryOf, defaultCategories } from '../rules.ts';
import { command } from '../run.ts';
import { minutes, type WorkHours } from '../time.ts';
import type { Api, Download, Graph } from './client.ts';
import { type Landing, landingsOf } from './landed.ts';
import { type Pull, toPull } from './pulls.ts';

export type Job = JobData;
/** やり直す前の、1 回目の結果 */
export type FirstTry = { conclusion: string; end: number; jobs: Job[] };

export type Run = {
  id: number;
  /** ワークフローの名前 */
  workflow: string;
  /** 何回目か。やり直すと増え、end だけが新しくなる */
  attempt: number;
  sha: string;
  branch: string;
  /** そのブランチがあるリポジトリ。消えたフォークなら null */
  headRepo: string | null;
  start: number;
  /** 分からなければ、始まりと同じ */
  end: number;
  /** end が分かっている。かかった時間は、これが true の回だけで測る */
  timed: boolean;
  conclusion: string;
};
/** 既定ブランチが赤かった区間。落ちた回の終わりから、次に通った回の終わりまで。続いていれば null */
export type Red = { from: number; minutes: number | null };
export type Issue = { number: number; created: number; outside: boolean };
export type Size = { category: string; files: number; lines: number };
/** PR の CI と、マージした後の既定ブランチの CI。走っていなければ null */
export type Checks = { fails: number | null; brokeMain: boolean | null };

/** リポジトリごとの設定 */
export type RepoOptions = {
  /** `owner/name` */
  repo: string;
  /** 検査のワークフローのファイル名（`ci.yml`）。省くと、全部のワークフローを数える */
  ci?: string;
  /** 人がマージすると決めている PR のラベル。省くと、マージしたのがボットかどうかで分ける */
  humanMergeLabel?: string;
  /** 手元のクローン。渡すと、チェックアウトしている版の行数を数える */
  clone?: string;
  /** ダウンロード数を足す npm のパッケージ */
  npm?: string;
  categories?: readonly Category[];
  /** CI が出すテスト結果（JUnit）とカバレッジ（LCOV、Cobertura、Istanbul）の場所。省くと読まない */
  results?: ResultsFrom;
  /**
   * GitHub の外の課題（tickets）と障害（incidents）のファイル。JSON Lines か JSON の配列で、形は README の「外のデータ」。
   * incidents を書くと、失敗率と復旧をこれで数える。incident（ラベル）とは一緒に使えない
   */
  files?: OutsideFiles;
  /**
   * 何をデプロイとみなすか。省くとリリース（'releases'）。environment は GitHub のデプロイの環境の名前、
   * workflow はデプロイのワークフローのファイル名（`deploy.yml`）
   */
  deploys?: 'releases' | { environment: string } | { workflow: string };
  /** 本番の障害に付けるラベル。Issue でも、直した PR でもよい。省くと、既定ブランチの CI で代わりにする */
  incident?: string;
  /**
   * 働く時間（時）。決めると、サイクルタイム、レビュー、目標の時間を、その中だけで数える。
   * days は曜日で、0 が日曜。省くと月曜から金曜。時刻のずれは、全体の設定の tz
   */
  workHours?: WorkHours;
  /** チームで決めた目標。書いたものだけを見る */
  goals?: {
    /** 最初のレビューまでの時間 */
    reviewHours?: number;
    /** 最初のコミットから入るまでの時間 */
    cycleHours?: number;
    /** PR 1 本の行数 */
    lines?: number;
    /** ほかの人のレビューを通すか */
    reviewed?: boolean;
    /** 同時に開いておく本数 */
    openPulls?: number;
  };
  /** 何のための PR か。上から順に当て、当たらなければ「その他」。7 つまで。省くと、題名の観点で分ける */
  investments?: readonly { name: string; labels?: readonly string[]; title?: RegExp }[];
  /** 見積もりのラベル。1 つ目の括弧が数。省くと `points: 3`、`SP 3`、`estimate/3` など */
  points?: RegExp;
  /** Issue でないものが頼みごとのとき。pattern の 1 つ目の括弧が id、startedAt が id ごとの始まり（ISO 8601） */
  requests?: { pattern: RegExp; startedAt: Readonly<Record<string, string>> };
};

export type Repo = {
  name: string;
  branch: string;
  private: boolean;
  created: number;
  stars: number;
  forks: number;
  options: RepoOptions;
  /** GitHub から取ったままのデータ。下のものは、これに設定の分け方を当てたもの */
  data: Data;
  categories: readonly Category[];
  pulls: () => Promise<Pull[]>;
  /** PR の番号ごとの、CI の結果。CI の回の結び方は linksOf */
  checks: () => Promise<Map<number, Checks>>;
  /** 既定ブランチの CI。古い順 */
  mainRuns: () => Promise<Run[]>;
  /** PR の CI。古い順 */
  pullRuns: () => Promise<Run[]>;
  red: () => Promise<Red[]>;
  /** 回ごとのジョブ。1 回につき 1 度 API を呼ぶので、要る回だけを渡す。順番は入力と同じ */
  jobs: (runs: readonly Run[]) => Promise<Job[][]>;
  /** PR の番号ごとの CI。古い順。どの PR の回か決まらないものは入らない */
  runsByPull: () => Promise<Map<number, Run[]>>;
  /** PR の CI を、何で PR に結んだか。none は、どの PR のものか決まらず、runsByPull と checks に入らない回 */
  linked: () => Promise<{ total: number; sha: number; branch: number; none: number }>;
  /** 回ごとの、やり直す前の結果。1 回につき 1〜2 度 API を呼ぶ。順番は入力と同じ */
  firstTries: (runs: readonly Run[]) => Promise<FirstTry[]>;
  /** コミットごとの、変えたファイルの名前。1 つにつき 1 度 API を呼ぶ。順番は入力と同じ */
  commitFiles: (shas: readonly string[]) => Promise<string[][]>;
  /** リリースを出した時刻。古い順 */
  releases: () => Promise<number[]>;
  issues: () => Promise<Issue[]>;
  /** PR の番号ごとの、会話とレビューのコメントの数 */
  comments: () => Promise<Map<number, number>>;
  /** 既定ブランチに入った変更。PR で入ったものと、直接入れたもの。古い順 */
  landings: () => Promise<Landing[]>;
  /** 既定ブランチのコミットの文 */
  commits: () => Promise<string[]>;
  /** クローンが無ければ空 */
  size: () => Promise<Size[]>;
  /** GitHub の REST を読む。道は `repos/<owner>/<name>/` から後ろ */
  api: (path: string) => Promise<unknown>;
  /** 読むときに付いた注意（上限で切れた、など） */
  notes: string[];
};

export type ReadOptions = {
  since: number | null;
  maxPulls: number;
  maxRows?: number;
  cache: string;
  download?: Download;
  graph?: Graph;
};

type Result = Pick<Run, 'sha' | 'conclusion'>;
/** CI の回を結ぶのに見るもの */
export type Linkable = Pick<Pull, 'number' | 'branch' | 'headRepo' | 'created' | 'closed' | 'shas'>;
type PullRun = Pick<Run, 'sha' | 'branch' | 'headRepo' | 'start' | 'conclusion'>;
const decided = (run: Result): boolean =>
  run.conclusion === 'failure' || run.conclusion === 'success';

export function redSpans(mainRuns: readonly Pick<Run, 'start' | 'end' | 'conclusion'>[]): Red[] {
  const out: Red[] = [];
  let from: number | null = null;
  // oxlint-disable-next-line no-restricted-syntax -- いつから赤いかを持って、古い順に進む
  for (const run of mainRuns) {
    if (run.conclusion === 'failure') from ??= run.end;
    else if (run.conclusion === 'success' && from !== null && run.end > from) {
      out.push({ from, minutes: minutes(from, run.end) });
      from = null;
    }
  }
  if (from !== null) out.push({ from, minutes: null });
  return out;
}

const wasOpen = (pr: Linkable, run: PullRun): boolean =>
  pr.created <= run.start && run.start <= (pr.closed ?? Infinity);

/**
 * PR に結んだ手がかり。sha は、コミットが今もその PR にある。branch は、コミットは無い（force-push で作り直した）が、
 * 走ったときに同じブランチから開いていた
 */
export type LinkedBy = 'sha' | 'branch';
type Link<R> = { run: R; pull: number; by: LinkedBy };

/**
 * CI の回を PR に結ぶ。having は、同じコミットがある PR。同じコミットは、積んだ PR や、ほかの PR を取りこんだ PR、
 * 同じブランチから出し直した PR にも入る。named は、同じ名前のブランチの PR。名前は使い回され、フォークとも重なる。
 * PR の CI は、その PR が開いている間に、その PR のブランチで走る。だから、両方に合うものを上から選ぶ
 */
function linkOf(
  run: PullRun,
  having: readonly Linkable[],
  named: readonly Linkable[],
): { pr: Linkable; by: LinkedBy } | null {
  const own = (pr: Linkable): boolean => pr.branch === run.branch && pr.headRepo === run.headRepo;
  const open = having.filter((pr) => wasOpen(pr, run));
  const exact = open.find(own);
  if (exact !== undefined) return { pr: exact, by: 'sha' };
  // 1 本に決まらなければ、選ばない
  const [branch, ...others] = named.filter((pr) => own(pr) && wasOpen(pr, run));
  if (branch !== undefined && others.length === 0) return { pr: branch, by: 'branch' };
  // ブランチの名前を変えた PR と、閉じた直後に始まった回。それも無ければ、読んでいない PR の回とみなす
  const pr = open[0] ?? having.findLast((one) => own(one) && one.created <= run.start);
  return pr === undefined ? null : { pr, by: 'sha' };
}

/** PR に結べた回だけを、入力の順で返す */
export function linksOf<R extends PullRun>(
  pulls: readonly Linkable[],
  pullRuns: readonly R[],
): Link<R>[] {
  const having = new Map<string, Linkable[]>();
  pulls.forEach((pr) => {
    pr.shas.forEach((sha) => {
      having.set(sha, [...(having.get(sha) ?? []), pr]);
    });
  });
  const named = Map.groupBy(pulls, ({ branch }) => branch);
  return pullRuns.flatMap((run): Link<R>[] => {
    const link = linkOf(run, having.get(run.sha) ?? [], named.get(run.branch) ?? []);
    return link === null ? [] : [{ run, pull: link.pr.number, by: link.by }];
  });
}

export function runsByPullOf<R extends PullRun>(
  pulls: readonly Linkable[],
  pullRuns: readonly R[],
): Map<number, R[]> {
  const byPull = Map.groupBy(linksOf(pulls, pullRuns), ({ pull }) => pull);
  return new Map([...byPull].map(([pull, links]) => [pull, links.map(({ run }) => run)]));
}

export function checksOf(
  pulls: readonly Pull[],
  mainRuns: readonly Result[],
  pullRuns: readonly PullRun[],
): Map<number, Checks> {
  const out = new Map<number, Checks>(
    pulls.map((pr) => [pr.number, { fails: null, brokeMain: null }]),
  );
  runsByPullOf(pulls, pullRuns.filter(decided)).forEach((runs, number) => {
    const row = out.get(number);
    if (row !== undefined) row.fails = runs.filter((run) => run.conclusion === 'failure').length;
  });
  const ran = mainRuns.filter(decided);
  const failed = new Set(ran.filter((run) => run.conclusion === 'failure').map((run) => run.sha));
  const judged = new Set(ran.map((run) => run.sha));
  pulls.forEach((pr) => {
    const row = out.get(pr.number);
    if (row !== undefined && pr.merged !== null && judged.has(pr.mergeSha))
      row.brokeMain = failed.has(pr.mergeSha);
  });
  return out;
}

async function sizeOf(clone: string, categories: readonly Category[]): Promise<Size[]> {
  const size = new Map(categoryNames(categories).map((c) => [c, { files: 0, lines: 0 }]));
  const args = ['-C', clone, 'grep', '-I', '-c', '', 'HEAD', '--', '.'];
  const { stdout } = await command('git', args, { maxBuffer: 256 * 1024 * 1024 });
  stdout.split('\n').forEach((line) => {
    const found = /^HEAD:(.*):(\d+)$/u.exec(line);
    const row = size.get(categoryOf(found?.[1] ?? '', categories));
    if (found === null || row === undefined) return;
    row.files += 1;
    row.lines += Number(found[2]);
  });
  return [...size].map(([category, row]) => ({ category, ...row }));
}

const once = <T>(work: () => Promise<T>): (() => Promise<T>) => {
  let got: Promise<T> | undefined;
  return () => (got ??= work());
};

/** 時間切れと、始められなかった回も、落ちた回に数える */
const FAILED = new Set(['timed_out', 'startup_failure']);
const outcomeOf = (conclusion: string | null): string =>
  conclusion === null ? 'in_progress' : FAILED.has(conclusion) ? 'failure' : conclusion;
export const toRun = (run: RunData): Run => ({
  id: run.id,
  workflow: run.workflow,
  attempt: run.attempt,
  sha: run.sha,
  branch: run.branch,
  headRepo: run.headRepo,
  start: run.createdAt,
  end: run.endedAt ?? run.startedAt,
  timed: run.endedAt !== null,
  conclusion: outcomeOf(run.conclusion),
});

export async function openRepo(api: Api, options: RepoOptions, read: ReadOptions): Promise<Repo> {
  const data = await openData(api, {
    ...read,
    repo: options.repo,
    cache: join(read.cache, options.repo.replace('/', '__')),
    ...(options.results === undefined ? {} : { results: options.results }),
    ...(options.files === undefined ? {} : { files: options.files }),
  });
  const { defaultBranch: branch, owner } = data.repo;
  const categories = options.categories ?? defaultCategories;

  const pulls = once(async () => {
    const allPulls = await data.pulls();
    return allPulls.map((pull) =>
      toPull(pull, { categories, humanMergeLabel: options.humanMergeLabel }),
    );
  });
  const runs = async (wanted: (run: RunData) => boolean): Promise<Run[]> => {
    const allRuns = await data.runs(options.ci);
    return allRuns.filter(wanted).map(toRun);
  };
  const mainRuns = once(() => runs((run) => run.event === 'push' && run.branch === branch));
  const pullRuns = once(() => runs((run) => run.event === 'pull_request'));
  const runsByPull = once(async () => runsByPullOf(await pulls(), await pullRuns()));

  return {
    name: options.repo,
    branch,
    private: data.repo.private,
    created: data.repo.createdAt,
    stars: data.repo.stars,
    forks: data.repo.forks,
    options,
    data,
    categories,
    notes: [],
    pulls,
    mainRuns,
    pullRuns,
    checks: once(async () => checksOf(await pulls(), await mainRuns(), await pullRuns())),
    red: once(async () => redSpans(await mainRuns())),
    jobs: (list) => data.jobs(list),
    runsByPull,
    linked: once(async () => {
      const allRuns = await pullRuns();
      const total = allRuns.length;
      const links = linksOf(await pulls(), await pullRuns());
      const sha = links.filter(({ by }) => by === 'sha').length;
      return { total, sha, branch: links.length - sha, none: total - links.length };
    }),
    firstTries: async (list) => {
      const again = list.filter(({ attempt }) => attempt > 1).map(({ id }) => ({ id, attempt: 1 }));
      const attempts = await data.attempts(again);
      const before = new Map(attempts.map((row) => [row.run, row]));
      const tries = list.map((run) => {
        const { conclusion, endedAt } = before.get(run.id) ?? {
          conclusion: run.conclusion,
          endedAt: run.end,
        };
        return { ...run, attempt: 1, conclusion: outcomeOf(conclusion), end: endedAt ?? run.end };
      });
      const jobs = await data.jobs(tries);
      return tries.map(({ conclusion, end }, i) => {
        const own = jobs[i] ?? [];
        // 回の end は、GitHub の記録では後から動くことがあるので、ジョブの終わりを見る
        const ends = own.map((job) => job.end);
        return { conclusion, end: ends.length > 0 ? Math.max(...ends) : end, jobs: own };
      });
    },
    commitFiles: async (shas) => {
      const lists = await data.commitFiles(shas);
      return lists.map((files) => files.map(({ name }) => name));
    },
    releases: once(async () => {
      const releases = await data.releases();
      return releases.map(({ publishedAt }) => publishedAt);
    }),
    issues: once(async () => {
      const issues = await data.issues();
      return issues.map(({ number, createdAt, author, association }) => ({
        number,
        created: createdAt,
        outside:
          author.login !== owner && !['OWNER', 'MEMBER', 'COLLABORATOR'].includes(association),
      }));
    }),
    comments: once(async () => {
      const allPulls = await pulls();
      const out = new Map(allPulls.map((pr) => [pr.number, 0]));
      const comments = await data.comments();
      comments.forEach(({ number }) => {
        const had = out.get(number);
        if (had !== undefined) out.set(number, had + 1);
      });
      return out;
    }),
    landings: once(async () => landingsOf(await data.commits(), await pulls())),
    commits: once(async () => {
      const commits = await data.commits();
      return commits.map(({ message }) => message);
    }),
    size: once(() =>
      options.clone === undefined ? Promise.resolve([]) : sizeOf(options.clone, categories),
    ),
    api: (path) => data.api(path),
  };
}
