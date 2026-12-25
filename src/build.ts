/** 設定からレポートの中身を組む。ファイルには書かない。 */
import type { Icon } from '@soroe/icons/preact';

import { type Coverage, DATASETS } from './data/types.ts';
import { messageOf, UsageError } from './errors.ts';
import {
  type Api,
  connect,
  connectDownload,
  connectGraph,
  type Download,
  type Graph,
  RateLimitError,
} from './github/client.ts';
import { openRepo, type Repo, type RepoOptions } from './github/repo.ts';
import { percent } from './math.ts';
import { type Period, periodOf } from './period.ts';
import { type Finding, OTHER, type Panel, type Plugin, type ViewContext } from './plugin.ts';
import { isStandard, standard } from './plugins/index.ts';
import type { Digest } from './render/digest.ts';
import { type Bucket, pickBucket, stamp } from './time.ts';
import { mergeRows } from './view/merge.ts';
import { type Rows, rowsOf } from './view/rows.ts';
import { choicesOf, type Screen, screenOf } from './view/screen.ts';
import { type Choices, readView, type View, type ViewConfig } from './view/view.ts';

export type Config = {
  /**
   * 誰に見せるレポートか。省くと 'public'。
   * 'public' では、非公開リポジトリがあると作らずに止まり、自作のプラグインは publish に書いたものだけを出す。
   */
  audience?: 'public' | 'internal';
  /** `owner/name` か、リポジトリごとの設定 */
  repos: readonly (string | RepoOptions)[];
  /** 省くと standard()。最初は出さないものは standard({ with: ['collisions'] }) のように足す */
  plugins?: readonly Plugin[];
  /** 公開のレポートに出してよい、自作のプラグインの名前 */
  publish?: readonly string[];
  /** 時刻を書くときの、UTC からのずれ（時間）。日本は 9。省くと 0 */
  tz?: number;
  /** この日（`YYYY-MM-DD`）より後だけを見る */
  since?: string;
  /** 読む PR の上限（リポジトリごとに、新しい方から）。省くと 5000 */
  maxPulls?: number;
  /** ほかの一覧（CI の実行、コメントなど）の、種類ごとの上限。リポジトリごとに、新しい方から。省くと 20000 */
  maxRows?: number;
  /** グラフの区切り。省くと、期間の長さから決める */
  bucket?: Bucket;
  /** リポジトリのページの見せ方。`{ pages: ['report'] }` なら、全部の指標を並べただけの 1 枚になる */
  view?: ViewConfig;
  /** まとめのページの見せ方。書かなかったものは view と同じ。panels だけは引き継がず、リポジトリを比べる形になる */
  overview?: ViewConfig;
  /** digest.txt（変わった所だけの、短い知らせの文面）の中身 */
  digest?: Digest;
};

export const defineConfig = (config: Config): Config => config;

export type Section = {
  plugin: string;
  title: string;
  icon: Icon | null;
  group: string;
  lead: string;
  panels: readonly Panel[];
  /** 集めている途中で落ちた */
  failed: boolean;
};
export type Page = {
  /** `owner/name`。まとめのページは null */
  repo: string | null;
  /** まとめのページでは、どのリポジトリのものかが付く */
  findings: (Finding & { repo?: string })[];
  sections: Section[];
  notes: string[];
  /** 触れる見せ方に渡すもの。全部の指標だけのページでは null */
  screen: Screen | null;
};
export type Report = {
  audience: 'public' | 'internal';
  period: Period;
  /** リポジトリが 1 つなら null */
  overview: Page | null;
  pages: Page[];
  /** publish に無いので出さなかったプラグイン */
  dropped: string[];
  /** 落ちたプラグインの、名前と訳。レポートには訳を書かない */
  failures: { plugin: string; error: string }[];
  digest: Digest;
};

export type BuildOptions = {
  cache: string;
  /** 試験で差し替える */
  api?: Api;
  download?: Download;
  graph?: Graph;
  now?: number;
  /** API の回数が尽きたら、戻るまで待つ */
  wait?: boolean;
};

function check(config: Config, plugins: readonly Plugin[]): RepoOptions[] {
  const repos = config.repos.map((repo) => (typeof repo === 'string' ? { repo } : repo));
  if (repos.length === 0) throw new UsageError('repos が空。見るリポジトリを 1 つは書く');
  repos.forEach(({ repo }, i) => {
    if (!/^[\w.-]+\/[\w.-]+$/u.test(repo))
      throw new UsageError(`repos の ${i + 1} 番目が owner/name の形でない`);
  });
  if (new Set(repos.map(({ repo }) => repo.toLowerCase())).size < repos.length)
    throw new UsageError('repos に同じリポジトリが 2 回ある');
  repos.forEach(({ workHours }, i) => {
    if (
      workHours !== undefined &&
      !(workHours.from >= 0 && workHours.from < workHours.to && workHours.to <= 24)
    )
      throw new UsageError(
        `repos の ${i + 1} 番目の workHours は、0 から 24 の間で、from を to より前にする`,
      );
  });
  repos.forEach(({ incident, files }, i) => {
    if (incident !== undefined && files?.incidents !== undefined)
      throw new UsageError(
        `repos の ${i + 1} 番目に、incident と files の incidents がある。同じ障害を 2 回数えるので、どちらかにする`,
      );
  });
  const names = plugins.map(({ name }) => name);
  const twice = names.find((name, i) => names.indexOf(name) !== i);
  if (twice !== undefined) throw new UsageError(`プラグインの名前「${twice}」が 2 つある`);
  const unknown = (config.publish ?? []).find((name) => !names.includes(name));
  if (unknown !== undefined)
    throw new UsageError(`publish の「${unknown}」という名前のプラグインが無い`);
  if (config.tz !== undefined && !Number.isFinite(config.tz)) throw new UsageError('tz は数字で');
  if (config.since !== undefined && Number.isNaN(Date.parse(config.since)))
    throw new UsageError('since は YYYY-MM-DD で');
  const { url, most } = config.digest ?? {};
  if (url !== undefined && !/^https?:$/u.test(URL.parse(url)?.protocol ?? ''))
    throw new UsageError('digest の url は、http か https で始まる URL で');
  if (most !== undefined && !(Number.isInteger(most) && most > 0))
    throw new UsageError('digest の most は、1 以上の整数で');
  return repos;
}

export const limited = (at: string): UsageError =>
  new UsageError(
    `GitHub の API の回数の上限に当たったので、書かずに止まった。${at} に戻る。読んだ分は控えてあるので、同じコマンドで続きから読める。--wait を付けると、戻るまで待つ`,
  );

/** 数字が欠けている訳。自分で設定したもの（since など）は書かない */
export const missing = (coverage: readonly Coverage[]): string[] =>
  coverage.flatMap(({ data, gaps }) =>
    gaps.filter(({ kind }) => kind !== 'setting').map(({ text }) => `${DATASETS[data]}: ${text}。`),
  );

/** コミットで PR に結べなかった CI があれば、その割合を注意に書く */
async function loose(repo: Repo): Promise<string[]> {
  // CI を読めなかったことは、missing が書く
  const { total, branch, none } = await repo
    .linked()
    .catch(() => ({ total: 0, branch: 0, none: 0 }));
  const share = (count: number): string =>
    `PR の CI ${total} 回のうち ${count} 回（${percent(count, total)}%）は、`;
  return [
    ...(branch === 0
      ? []
      : [
          `${share(branch)}コミットが PR に残っていない（force-push など）ので、走ったときに開いていた同じブランチの PR のものとした。`,
        ]),
    ...(none === 0
      ? []
      : [
          `${share(none)}どの PR のものか分からないので、PR ごとの数字（一発で通った PR など）に入れていない。`,
        ]),
  ];
}

/**
 * 働く時間だけで数えていれば、そう書く。ほかのレポートの数字と、そのまま比べられない。
 * 1 人のリポジトリでは、設定がその人の働く時間になるので、公開のレポートには何時から何時かを書かない
 */
function worked({ options: { workHours } }: Repo, audience: Report['audience']): string[] {
  if (workHours === undefined) return [];
  const days = (workHours.days ?? [1, 2, 3, 4, 5]).map((day) => '日月火水木金土'[day]).join('');
  const span =
    audience === 'public'
      ? '設定した働く時間'
      : `働く時間（${days}の ${workHours.from} 時から ${workHours.to} 時）`;
  return [`サイクルタイム、レビュー、目標の時間は、${span}だけで数えた。`];
}

type Opened = {
  repos: Repo[];
  now: number;
  audience: 'public' | 'internal';
  at: (error: RateLimitError) => string;
};

/** 設定を確かめて、リポジトリを開く。レポートを作るときも、データを書き出すときも、ここを通る */
export async function open(config: Config, options: BuildOptions): Promise<Opened> {
  // 'internal' と書いたときだけゆるめる。書き間違いは、公開向けの厳しいほうに倒す
  const audience = config.audience === 'internal' ? 'internal' : 'public';
  const wanted = check(config, config.plugins ?? standard());
  const api = options.api ?? (await connect({ wait: options.wait ?? false }));
  const download = options.download ?? (await connectDownload({ wait: options.wait ?? false }));
  const graph = options.graph ?? (options.api === undefined ? await connectGraph() : undefined);
  const at = (error: RateLimitError): string => stamp(error.at, config.tz ?? 0);
  const read = {
    since: config.since === undefined ? null : Date.parse(config.since),
    maxPulls: config.maxPulls ?? 5000,
    ...(config.maxRows === undefined ? {} : { maxRows: config.maxRows }),
    cache: options.cache,
    download,
    ...(graph === undefined ? {} : { graph }),
  };

  // 公開リポジトリでは CI のログも公開される。読めないときも非公開のときも、名前ではなく順番で伝える
  const repos: Repo[] = [];
  // oxlint-disable-next-line no-restricted-syntax -- 1 つずつ読む。読めなければ、何番目かを伝えて止まる
  for (const [i, wantedRepo] of wanted.entries()) {
    // oxlint-disable-next-line no-await-in-loop -- 上と同じ
    const repo = await openRepo(api, wantedRepo, read).catch((error: unknown) => {
      if (error instanceof RateLimitError) throw limited(at(error));
      throw new UsageError(
        `repos の ${i + 1} 番目を読めない。名前か、トークンの権限を確かめる（通信のこともある）`,
      );
    });
    if (audience === 'public' && repo.private)
      throw new UsageError(
        `repos の ${i + 1} 番目は非公開なので、公開向けには出せない。内側だけで使うなら audience を 'internal' にする（--internal でもよい）`,
      );
    repos.push(repo);
  }
  return { repos, now: options.now ?? Date.now(), audience, at };
}

function viewFrom(name: 'view' | 'overview', given: ViewConfig, able: Choices): View {
  try {
    return readView(given, able);
  } catch (error) {
    throw new UsageError(`設定の ${name} が読めない。${messageOf(error)}`);
  }
}
const emptyPage = (repo: string | null): Page => ({
  repo,
  findings: [],
  sections: [],
  notes: [],
  screen: null,
});
/** 並べただけのもの（report）のほかに、出す見せ方があるか */
const touched = ({ pages }: View): boolean => pages.some((id) => id !== 'report');

export async function build(config: Config, options: BuildOptions): Promise<Report> {
  const plugins = config.plugins ?? standard();
  const { repos, now, audience, at } = await open(config, options);

  const used = plugins.filter(
    (p) => audience === 'internal' || isStandard(p) || config.publish?.includes(p.name) === true,
  );
  const dropped = plugins.filter((p) => !used.includes(p)).map((p) => p.name);

  const created: number[] = [];
  // oxlint-disable-next-line no-restricted-syntax -- 1 つずつ読む。読めなければ、何番目かを伝えて止まる
  for (const [i, repo] of repos.entries()) {
    // oxlint-disable-next-line no-await-in-loop -- 上と同じ
    const pulls = await repo.pulls().catch((error: unknown) => {
      if (error instanceof RateLimitError) throw limited(at(error));
      const why = repo.data
        .coverage()
        .find(({ data }) => data === 'pulls')
        ?.gaps.at(-1)?.text;
      throw new UsageError(`repos の ${i + 1} 番目の PR を読めない。${why ?? ''}`);
    });
    pulls.forEach((pr) => {
      created.push(pr.created);
    });
  }
  // PR を使わない開発なら、コミットで期間を決める。読めなかったことは、注意に出る
  if (created.length === 0) {
    const commits = await Promise.all(repos.map((repo) => repo.data.commits().catch(() => [])));
    commits.flat().forEach(({ committedAt }) => {
      created.push(committedAt ?? now);
    });
  }
  const first = created.reduce((a, b) => Math.min(a, b), now);
  const period = periodOf(now, config.tz ?? 0, config.bucket ?? pickBucket(first, now));

  const choices = choicesOf(
    period,
    audience === 'internal',
    used.map(({ name }) => name),
  );
  const view = viewFrom('view', config.view ?? {}, choices);
  const { panels: _, ...shared } = config.view ?? {};
  const together: ViewConfig = { ...shared, ...config.overview };
  const both = viewFrom('overview', together, { ...choices, many: true });

  const failures: Report['failures'] = [];
  const pages = repos.map((repo) => emptyPage(repo.name));
  const overview = repos.length > 1 ? emptyPage(null) : null;

  // oxlint-disable-next-line no-restricted-syntax -- 1 つずつ集める。前の指標が読んだものを使い回し、API を一度に呼びすぎない
  for (const plugin of used) {
    const section = (panels: readonly Panel[], failed = false): Section => ({
      plugin: plugin.name,
      title: plugin.title ?? plugin.name,
      icon: plugin.icon ?? null,
      group: plugin.group ?? OTHER,
      lead: plugin.lead ?? '',
      panels,
      failed,
    });
    const fail = (error: unknown): void => {
      failures.push({ plugin: plugin.name, error: String(error) });
    };
    const all: { repo: string; data: unknown }[] = [];
    // oxlint-disable-next-line no-restricted-syntax -- 上と同じ
    for (const [i, repo] of repos.entries()) {
      const target = pages[i];
      if (target === undefined) continue;
      const context: ViewContext = { repo: { name: repo.name, branch: repo.branch }, period };
      try {
        // oxlint-disable-next-line no-await-in-loop -- 上と同じ
        const data: unknown = await plugin.collect({ repo, period });
        const panels = plugin.panels?.(data, context) ?? [];
        const findings = plugin.findings?.(data, context) ?? [];
        if (panels.length > 0) target.sections.push(section(panels));
        target.findings.push(...findings.map((finding) => ({ ...finding, plugin: plugin.name })));
        all.push({ repo: repo.name, data });
      } catch (error) {
        // 残りの指標も同じ所で落ちる。欠けだらけのレポートを書かずに止まる
        if (error instanceof RateLimitError) throw limited(at(error));
        fail(error);
        target.sections.push(section([], true));
      }
    }
    if (overview === null || plugin.overview === undefined) continue;
    try {
      // 欠けたまま「全体」を出すと、正しい合計に見えてしまう
      const panels = all.length === repos.length ? plugin.overview(all, { period }) : null;
      if (panels === null) overview.sections.push({ ...section([], true), lead: '' });
      else if (panels.length > 0) overview.sections.push({ ...section(panels), lead: '' });
    } catch (error) {
      fail(error);
      overview.sections.push({ ...section([], true), lead: '' });
    }
  }

  // oxlint-disable-next-line no-restricted-syntax -- 1 つずつ読み、API を一度に呼びすぎない
  for (const [i, repo] of repos.entries())
    pages[i]?.notes.push(
      ...worked(repo, audience),
      ...repo.notes,
      // oxlint-disable-next-line no-await-in-loop -- 上と同じ
      ...(await loose(repo)),
      ...missing(repo.data.coverage()),
    );
  const comparing = overview !== null && touched(both);
  const read: Rows[] = [];
  if (touched(view) || comparing)
    // oxlint-disable-next-line no-restricted-syntax -- 1 つずつ読み、API を一度に呼びすぎない
    for (const [i, repo] of repos.entries()) {
      const target = pages[i];
      if (target === undefined) continue;
      try {
        // oxlint-disable-next-line no-await-in-loop -- 上と同じ
        const rows = await rowsOf(repo, now, period.tz, choices.rows);
        read.push(rows);
        if (!touched(view)) continue;
        const { findings, sections, notes } = target;
        const own = { ...choices, shown: sections.map(({ plugin }) => plugin) };
        target.screen = screenOf(
          rows,
          period,
          readView(config.view ?? {}, own),
          own,
          findings,
          sections,
          notes.length,
        );
      } catch (error) {
        if (error instanceof RateLimitError) throw limited(at(error));
        target.notes.push('PR か CI を読めなかったので、全部の指標だけを出している。');
      }
    }
  if (overview !== null && comparing) {
    if (read.length < pages.length)
      overview.notes.push(
        'PR か CI を読めなかったリポジトリがあるので、全部の指標だけを出している。',
      );
    else {
      const own = { ...choices, many: true, shown: overview.sections.map(({ plugin }) => plugin) };
      const whole = readView(together, own);
      const members = read.flatMap((rows, i) => {
        const target = pages[i];
        if (target === undefined) return [];
        const { findings, sections, notes, repo } = target;
        const single = { ...choices, rows: false, shown: sections.map(({ plugin }) => plugin) };
        const shown = screenOf(rows, period, whole, single, findings, sections, notes.length);
        return [{ ...shown, repo: repo ?? '' }];
      });
      overview.screen = screenOf(
        mergeRows(read),
        period,
        whole,
        own,
        [],
        overview.sections,
        overview.notes.length,
        members,
      );
    }
  }
  if (overview !== null)
    overview.findings.push(
      ...pages.flatMap(({ repo, findings }) =>
        findings
          .filter(({ tone }) => tone !== 'thin')
          .map((finding) => (repo === null ? finding : { ...finding, repo })),
      ),
    );
  await Promise.all(repos.map((repo) => repo.data.finish()));
  return { audience, period, overview, pages, dropped, failures, digest: config.digest ?? {} };
}
