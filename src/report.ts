/** 作ったレポートの形。 */
import type { Icon } from '@najimu/icons/preact';

import type { Table } from './bi/table.ts';
import type { Period } from './period.ts';
import type { Finding, Panel } from './plugin.ts';
import type { Digest } from './render/digest.ts';
import type { Variant } from './variants.ts';
import type { Screen } from './view/screen.ts';

export type Section = {
  plugin: string;
  title: string;
  icon: Icon | null;
  group: string;
  lead: string;
  /** プラグインの follows */
  follows: 'term' | 'all' | undefined;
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
  /** 直近とその前を比べなかった訳。比べたなら空 */
  lack: string;
  /** 画面で選べる、ほかの長さの中身 */
  variants: Variant[];
  /** 触れる見せ方に渡すもの。全部の指標だけのページでは null */
  screen: Screen | null;
  /** ボードで使う表。公開向けでは空 */
  tables: Table[];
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
  /** 見るだけの配信用。画面からボードを変えられなくし、いまの状況を出す */
  live?: boolean;
};
