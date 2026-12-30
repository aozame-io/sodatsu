/** 設定を確かめて、リポジトリを開く。 */
import { type Ask, askWeb } from './data/ask.ts';
import { UsageError } from './errors.ts';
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
import type { LiveConfig } from './live/write.ts';
import type { Plugin } from './plugin.ts';
import { standard } from './plugins/index.ts';
import type { Digest } from './render/digest.ts';
import { type Bucket, stamp } from './time.ts';
import { type TeamEvent, wrongIn } from './view/events.ts';
import type { ViewConfig } from './view/view.ts';
import { type Watch, wrongWatch } from './watch.ts';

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
  /**
   * チームに起きたこと（AI ツールを入れた、レビューの決まりを変えた、など）。画面で、その日の前後を比べられる。
   * 内側向けのレポートにだけ出る
   */
  events?: readonly TeamEvent[];
  /**
   * 自分で決めた数字の見張り。線を越えたら、変わった所と digest.txt の先頭に載せる。
   * 1 行ずつの表を数えるので、内側向けのレポートでだけ使える
   */
  watch?: readonly Watch[];
  /** digest.txt（変わった所だけの、短い知らせの文面）の中身 */
  digest?: Digest;
  /** `sodatsu build --live` で、Cloudflare Workers に出すときの設定 */
  live?: LiveConfig;
};

export const defineConfig = (config: Config): Config => config;

export type BuildOptions = {
  cache: string;
  /** 試験で差し替える */
  api?: Api;
  download?: Download;
  graph?: Graph;
  ask?: Ask;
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
  const secret = plugins.find(
    ({ name, internal }) => internal === true && config.publish?.includes(name) === true,
  );
  if (secret !== undefined)
    throw new UsageError(
      `publish の「${secret.name}」は、内側向けのレポートだけに出すもの。公開のレポートには出せない`,
    );
  const unknown = (config.publish ?? []).find((name) => !names.includes(name));
  if (unknown !== undefined)
    throw new UsageError(`publish の「${unknown}」という名前のプラグインが無い`);
  if (config.tz !== undefined && !Number.isFinite(config.tz)) throw new UsageError('tz は数字で');
  if (config.since !== undefined && Number.isNaN(Date.parse(config.since)))
    throw new UsageError('since は YYYY-MM-DD で');
  const event = wrongIn(
    config.events ?? [],
    repos.map(({ repo }) => repo),
  );
  if (event !== null) throw new UsageError(event);
  const { watch = [] } = config;
  // 黙って外すと、越えても知らせが来ない
  if (watch.length > 0 && config.audience !== 'internal')
    throw new UsageError("watch は、audience が 'internal' のときだけ使える");
  const line = wrongWatch(watch);
  if (line !== null) throw new UsageError(line);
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
  const download =
    options.download ??
    (options.api === undefined
      ? await connectDownload({ wait: options.wait ?? false })
      : undefined);
  const graph = options.graph ?? (options.api === undefined ? await connectGraph() : undefined);
  const ask = options.ask ?? (options.api === undefined ? askWeb : undefined);
  const at = (error: RateLimitError): string => stamp(error.at, config.tz ?? 0);
  const read = {
    since: config.since === undefined ? null : Date.parse(config.since),
    maxPulls: config.maxPulls ?? 5000,
    ...(config.maxRows === undefined ? {} : { maxRows: config.maxRows }),
    cache: options.cache,
    ...(download === undefined ? {} : { download }),
    ...(graph === undefined ? {} : { graph }),
    ...(ask === undefined ? {} : { ask }),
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
