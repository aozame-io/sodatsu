/** プラグインの形。標準の指標も、使う人が書くものも、これで作る。 */
import type { Icon } from '@najimu/icons/preact';
import type { ComponentChild } from 'preact';

import type { Table } from './bi/table.ts';
import type { Repo } from './github/repo.ts';
import type { Period, Point } from './period.ts';

export type Cell = string | number | null;

export type Panel =
  | {
      type: 'stat';
      label: string;
      value: string | number | null;
      unit?: string;
      hint?: string;
      /** その前の期間の値。渡すと、直近の value との差を矢印で出す。better は、どちらに動くと良いか */
      compare?: { prev: number | null; better?: 'up' | 'down' };
      /** 節をたたんだときに、見出しに出す数字。どれにも付けなければ、最初の stat */
      headline?: true;
    }
  | {
      type: 'line' | 'bars';
      title: string;
      unit?: string;
      points: readonly Point[];
      horizontal?: boolean;
    }
  /** 積み上げの棒。values は series と同じ順。series は 8 つまで。「その他」という名前は灰色になる */
  | {
      type: 'stacked';
      title: string;
      unit?: string;
      series: readonly string[];
      points: readonly { label: string; values: readonly number[] }[];
    }
  | {
      type: 'table';
      title: string;
      head: readonly string[];
      rows: readonly (readonly Cell[])[];
      /** 数え方を確かめるための表など、いつもは読まないもの。題名だけを見せ、押すと開く */
      folded?: true;
    }
  | { type: 'text'; text: string }
  /** Preact の部品。作るときに HTML にする。JSON と Markdown には題名だけが出る */
  | { type: 'html'; title: string; node: ComponentChild };

/** 付いてくる指標の分類。画面では、この順に並ぶ */
export const GROUPS = [
  '速さ',
  'CI と品質',
  '稼働',
  'レビューと PR',
  'リリース',
  '量と大きさ',
  '人と AI',
  'Issue と反応',
] as const;
export const OTHER = 'そのほか';

/** レポートの先頭に出す「変わった所」。thin は、比べるだけの本数が無いもの */
export type Finding = {
  text: string;
  tone: 'good' | 'bad' | 'neutral' | 'thin';
  /** 直近とその前を比べて言ったもの。その前のデータがそろっていなければ、レポートに出さない */
  compared?: true;
  /** 言ったプラグインの名前。書かなくてよい。レポートを作るときに付く */
  plugin?: string;
};

export type CollectContext = { repo: Repo; period: Period };
export type ViewContext = { repo: { name: string; branch: string }; period: Period };
export type OverviewContext = { period: Period };

// oxlint-disable-next-line typescript/no-explicit-any -- 集めるデータの形はプラグインごとに違い、1 つの一覧に並べる
export type Plugin<Data = any> = {
  /** 設定の publish に書く名前。1 つのレポートの中で重ならないもの */
  name: string;
  /** 見出し。省くと name */
  title?: string;
  /** 見出しと、画面でパネルを選ぶ一覧に付くアイコン。`sodatsu/icons` のもの */
  icon?: Icon;
  /** 画面でパネルを選ぶときの分類。GROUPS のどれかか、自分の言葉。省くと「そのほか」 */
  group?: string;
  /** 見出しの下の 1 文 */
  lead?: string;
  /**
   * 画面で期間を選んだとき、数字がどうなるか。
   * term は、panels と findings が context の period だけで期間を決めている。長さごとに呼び直して、選んだ長さの数字を見せる。
   * all は、パネルが全期間か、いまの数字。省くと、collect で受け取った長さのままと考え、そう書いて見せる
   */
  follows?: 'term' | 'all';
  /** 内側向けのレポートだけに出す。公開のレポートには、publish に書いても出さず、集めもしない */
  internal?: true;
  /** リポジトリごとに 1 回呼ばれる。返した値が、下の 3 つに渡る */
  collect: (context: CollectContext) => Data | Promise<Data>;
  /** リポジトリのページに出すパネル */
  panels?: (data: Data, context: ViewContext) => readonly Panel[];
  /** まとめのページに出すパネル。リポジトリが 2 つ以上のときに呼ばれる */
  overview?: (
    all: readonly { repo: string; data: Data }[],
    context: OverviewContext,
  ) => readonly Panel[];
  findings?: (data: Data, context: ViewContext) => readonly Finding[];
  /** 「ボード」で絞ったり集計したりできる表。内側向けのレポートにだけ入る */
  tables?: (data: Data, context: ViewContext) => readonly Table[];
};

/** data の型を collect から決めるためのもの。渡したものをそのまま返す */
export const definePlugin = <Data>(plugin: Plugin<Data>): Plugin<Data> => plugin;
