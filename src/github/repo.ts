/** プラグインに渡すリポジトリ。取ったデータ（data）に、設定の分け方を当てたもの。 */
import { join } from 'node:path';

import type { Ask } from '../data/ask.ts';
import type { OutsideFiles } from '../data/outside.ts';
import type { OwnTable } from '../data/ownTables.ts';
import { type Data, openData } from '../data/read.ts';
import type { ResultsFrom } from '../data/source.ts';
import type { RunData, TreeFileData } from '../data/types.ts';
import { sum } from '../math.ts';
import { once } from '../once.ts';
import {
  type Category,
  categoryNames,
  categoryOf,
  defaultCategories,
  type Investment,
} from '../rules.ts';
import type { WorkHours } from '../time.ts';
import type { Api, Download, Graph } from './client.ts';
import { type Landing, landingsOf } from './landed.ts';
import { type Checks, runsByPullOf, checksOf, linksOf } from './links.ts';
import { type Pull, toPull } from './pulls.ts';
import { type Run, type Red, type Job, type FirstTry, toRun, redSpans, outcomeOf } from './runs.ts';

export type Issue = { number: number; created: number; outside: boolean };
export type Size = { category: string; files: number; lines: number };

/** 動いているかを確かめるサイト */
export type Site = {
  /** レポートに出る名前。公開のレポートにも出る */
  name: string;
  /** http か https の URL。レポートにも記録にも書かない */
  url: string;
  /** 正しい HTTP の番号。省くと 200 番台 */
  status?: number;
  /** 答えに入っているはずの文字。番号が 200 でも、中身がエラーの画面なのを見つける */
  contains?: string;
};

/** リポジトリごとの設定 */
export type RepoOptions = {
  /** `owner/name` */
  repo: string;
  /** 検査のワークフローのファイル名（`ci.yml`）。省くと、全部のワークフローを数える */
  ci?: string;
  /** 人がマージすると決めている PR のラベル。省くと、マージしたのがボットかどうかで分ける */
  humanMergeLabel?: string;
  /** 手元のクローン。渡すと、チェックアウトしている版の行数と、履歴からファイルごとの変更を数える */
  clone?: string;
  /** これを越えたら「大きすぎるファイル」とみなす。省くと 500 行、1 MB（1000 × 1000 バイト） */
  fileLimits?: { lines?: number; bytes?: number };
  /**
   * ビルドした成果物の大きさ。artifacts は、見る GitHub Actions の成果物の名前（正規表現でもよい。省くと全部）、
   * folder は、レポートを作る前にビルドしておいた手元のフォルダ
   */
  builds?: { artifacts?: string | RegExp; folder?: string };
  /**
   * 依存パッケージの名前と版を、公開の置き場（npm など）と弱点の一覧（OSV）に送って調べるか。
   * 省くと、公開リポジトリだけ調べる。非公開では、社内だけのパッケージの名前も送ることになる
   */
  checkPackages?: boolean;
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
   * 自分で置いたファイル（CSV、TSV、JSON）を、ボードで使う表にする。内側向けのレポートにだけ入る。
   * 形は README の「自分の表」
   */
  tables?: readonly OwnTable[];
  /** `sodatsu ping` が確かめるサイト。結果は files の uptime に足す（省くと sodatsu-uptime.jsonl） */
  sites?: readonly Site[];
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
  /**
   * 何のための PR か。上から順に当て、当たらなければ「その他」。7 つまで。省くと、題名の観点で分ける。
   * kind を書くと、機能の PR と直しの PR も、これで数える
   */
  investments?: readonly Investment[];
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
  ask?: Ask;
};

/** 分類ごとの、文字のファイルの数と行数 */
function sizeOf(files: readonly TreeFileData[], categories: readonly Category[]): Size[] {
  const text = files.filter(({ lines }) => (lines ?? 0) > 0);
  const found = Map.groupBy(text, ({ path }) => categoryOf(path, categories));
  return categoryNames(categories).map((category) => {
    const mine = found.get(category) ?? [];
    return { category, files: mine.length, lines: sum(mine.map(({ lines }) => lines ?? 0)) };
  });
}

export async function openRepo(api: Api, options: RepoOptions, read: ReadOptions): Promise<Repo> {
  const data = await openData(api, {
    ...read,
    repo: options.repo,
    cache: join(read.cache, options.repo.replace('/', '__')),
    ...(options.results === undefined ? {} : { results: options.results }),
    ...(options.clone === undefined ? {} : { clone: options.clone }),
    ...(options.files === undefined ? {} : { files: options.files }),
  });
  const { defaultBranch: branch, owner } = data.repo;
  const categories = options.categories ?? defaultCategories;

  const pulls = once(async () => {
    const allPulls = await data.pulls();
    return allPulls.map((pull) =>
      toPull(pull, {
        categories,
        humanMergeLabel: options.humanMergeLabel,
        investments: options.investments ?? [],
      }),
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
    size: once(async () =>
      options.clone === undefined ? [] : sizeOf(await data.files(), categories),
    ),
    api: (path) => data.api(path),
  };
}
