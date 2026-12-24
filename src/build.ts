/** 設定からレポートの中身を組む。ファイルには書かない。 */
import { type Api, connect } from './github/client.ts';
import { openRepo, type Repo, type RepoOptions } from './github/repo.ts';
import { type Period, periodOf } from './period.ts';
import type { Finding, Panel, Plugin, ViewContext } from './plugin.ts';
import { isStandard, standard } from './plugins/index.ts';
import { type Bucket, pickBucket } from './time.ts';

export type Config = {
  /**
   * 誰に見せるレポートか。省くと 'public'。
   * 'public' では、非公開リポジトリがあると作らずに止まり、自作のプラグインは publish に書いたものだけを出す。
   */
  audience?: 'public' | 'internal';
  /** `owner/name` か、リポジトリごとの設定 */
  repos: readonly (string | RepoOptions)[];
  /** 省くと、標準のもの全部 */
  plugins?: readonly Plugin[];
  /** 公開のレポートに出してよい、自作のプラグインの名前 */
  publish?: readonly string[];
  /** 時刻を書くときの、UTC からのずれ（時間）。日本は 9。省くと 0 */
  tz?: number;
  /** この日（`YYYY-MM-DD`）より後だけを見る */
  since?: string;
  /** 読む PR の上限（リポジトリごとに、新しい方から）。省くと 5000 */
  maxPulls?: number;
  /** グラフの区切り。省くと、期間の長さから決める */
  bucket?: Bucket;
};

export const defineConfig = (config: Config): Config => config;

export type Section = {
  plugin: string;
  title: string;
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
};

export type BuildOptions = {
  cache: string;
  /** 試験で差し替える */
  api?: Api;
  now?: number;
};

/** 使い方の間違い。CLI は、訳だけを見せて止まる */
export class UsageError extends Error {}

function check(config: Config, plugins: readonly Plugin[]): RepoOptions[] {
  const repos = config.repos.map((repo) => (typeof repo === 'string' ? { repo } : repo));
  if (repos.length === 0) throw new UsageError('repos が空。見るリポジトリを 1 つは書く');
  repos.forEach(({ repo }, i) => {
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo))
      throw new UsageError(`repos の ${i + 1} 番目が owner/name の形でない`);
  });
  if (new Set(repos.map(({ repo }) => repo.toLowerCase())).size < repos.length)
    throw new UsageError('repos に同じリポジトリが 2 回ある');
  const names = plugins.map(({ name }) => name);
  const twice = names.find((name, i) => names.indexOf(name) !== i);
  if (twice !== undefined) throw new UsageError(`プラグインの名前「${twice}」が 2 つある`);
  const unknown = (config.publish ?? []).find((name) => !names.includes(name));
  if (unknown !== undefined)
    throw new UsageError(`publish の「${unknown}」という名前のプラグインが無い`);
  if (config.tz !== undefined && !Number.isFinite(config.tz)) throw new UsageError('tz は数字で');
  if (config.since !== undefined && Number.isNaN(Date.parse(config.since)))
    throw new UsageError('since は YYYY-MM-DD で');
  return repos;
}

export async function build(config: Config, options: BuildOptions): Promise<Report> {
  // 'internal' と書いたときだけゆるめる。書き間違いは、公開向けの厳しいほうに倒す
  const audience = config.audience === 'internal' ? 'internal' : 'public';
  const plugins = config.plugins ?? standard();
  const wanted = check(config, plugins);
  const now = options.now ?? Date.now();
  const api = options.api ?? (await connect());
  const read = {
    since: config.since === undefined ? null : Date.parse(config.since),
    maxPulls: config.maxPulls ?? 5000,
    cache: options.cache,
  };

  // 公開リポジトリでは CI のログも公開される。読めないときも非公開のときも、名前ではなく順番で伝える
  const repos: Repo[] = [];
  for (const [i, wantedRepo] of wanted.entries()) {
    const repo = await openRepo(api, wantedRepo, read).catch(() => {
      throw new UsageError(
        `repos の ${i + 1} 番目を読めない。名前か、トークンの権限を確かめる（通信や、API の上限のこともある）`,
      );
    });
    if (audience === 'public' && repo.private)
      throw new UsageError(
        `repos の ${i + 1} 番目は非公開なので、公開のレポートには入れられない。内側で見るレポートなら audience を 'internal' にする`,
      );
    repos.push(repo);
  }

  const used = plugins.filter(
    (p) => audience === 'internal' || isStandard(p) || config.publish?.includes(p.name) === true,
  );
  const dropped = plugins.filter((p) => !used.includes(p)).map((p) => p.name);

  const created: number[] = [];
  for (const repo of repos) for (const pr of await repo.pulls()) created.push(pr.created);
  const first = created.reduce((a, b) => Math.min(a, b), now);
  const period = periodOf(now, config.tz ?? 0, config.bucket ?? pickBucket(first, now));

  const failures: Report['failures'] = [];
  const page = (repo: string | null): Page => ({ repo, findings: [], sections: [], notes: [] });
  const pages = repos.map((repo) => page(repo.name));
  const overview = repos.length > 1 ? page(null) : null;

  for (const plugin of used) {
    const section = (panels: readonly Panel[], failed = false): Section => ({
      plugin: plugin.name,
      title: plugin.title ?? plugin.name,
      lead: plugin.lead ?? '',
      panels,
      failed,
    });
    const fail = (error: unknown): void => {
      failures.push({ plugin: plugin.name, error: String(error) });
    };
    const all: { repo: string; data: unknown }[] = [];
    for (const [i, repo] of repos.entries()) {
      const target = pages[i] as Page;
      const context: ViewContext = { repo: { name: repo.name, branch: repo.branch }, period };
      try {
        const data: unknown = await plugin.collect({ repo, period });
        const panels = plugin.panels?.(data, context) ?? [];
        const findings = plugin.findings?.(data, context) ?? [];
        if (panels.length > 0) target.sections.push(section(panels));
        target.findings.push(...findings);
        all.push({ repo: repo.name, data });
      } catch (error) {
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

  repos.forEach((repo, i) => pages[i]?.notes.push(...repo.notes));
  if (overview !== null)
    for (const { repo, findings } of pages)
      overview.findings.push(
        ...findings
          .filter(({ tone }) => tone !== 'thin')
          .map((finding) => (repo === null ? finding : { ...finding, repo })),
      );
  return { audience, period, overview, pages, dropped, failures };
}
