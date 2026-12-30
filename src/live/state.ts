/** 「いまの状況」の形。Worker が作って配り、画面が読む。ブラウザと Worker の両方で動くので、node の道具は使わない。 */

/** GitHub を読む間隔。Cloudflare の決まった時刻の起動は、1 分がいちばん短い */
export const EVERY = 60_000;
/** 画面が読む場所。ページと同じ所に置く */
export const LIVE_PATH = 'live.json';

/** CI の結果。none は、CI が無いか、まだ始まっていない */
export type Check = 'passing' | 'failing' | 'running' | 'none';

type LivePull = { number: number; title: string; check: Check };
export type LiveNow = {
  /** 既定ブランチの名前と、その最後のコミットの CI */
  branch: string;
  main: Check;
  /** 開いている PR の数 */
  open: number;
  /** そのうち CI を見た数。多いときは、新しく動いた方から */
  seen: number;
  running: number;
  failing: number;
  /** 直近 24 時間にマージした数。100 で切れる */
  merged: number;
  /** 最後のリリース */
  release: { tag: string; at: number } | null;
  /** 開いている PR。題名が入るので、内側向けにだけ入れる */
  pulls: LivePull[] | null;
};
/** now が null なら、読めなかった */
export type LiveRepo = { repo: string; now: LiveNow | null };

export type LiveState = {
  /** 最後に GitHub を読めた時刻。まだなら null */
  at: number | null;
  /** その後に読めなかった時刻。読めていれば null */
  failedAt: number | null;
  repos: LiveRepo[];
};
/** 配る形。now は配った時刻で、見る人の時計がずれていても、何分前かを正しく出せる */
export type LiveAnswer = LiveState & {
  now: number;
  /** いま配っているレポートを作った時刻。開いているページのものと違えば、新しいものが出ている */
  report: number;
};

export type Access = {
  /** `https://<チーム>.cloudflareaccess.com` の、チームの名前 */
  team: string;
  /** Access のアプリケーションの AUD */
  aud: string;
};
/** レポートを書き出すときに決めて、Worker に渡すもの */
export type Settings = {
  audience: 'public' | 'internal';
  repos: readonly string[];
  report: number;
  access: Access | null;
};
