/** 見せ方が一緒に使う、いまの画面とリポジトリの名前。 */
import { createContext } from 'preact';
import { useContext } from 'preact/hooks';

import { type Happened, happenedBy } from '../view/events.ts';
import type { PullRow, Rows } from '../view/rows.ts';
import type { Screen } from '../view/screen.ts';
import type { Days, Term } from '../view/term.ts';
import type { View } from '../view/view.ts';

export type Links = { home: string; repos: readonly { name: string; href: string }[] };
export type App = {
  screen: Screen;
  /** ほかのリポジトリのページ。リポジトリが 1 つなら空 */
  links: Links;
  view: View;
  /** 見せ方を変えて、この端末に残す */
  saveView: (view: View) => void;
  /** いま見ている期間 */
  term: Term;
  /** 日で決めた期間。長さで見ていれば null */
  days: Days | null;
  /** 始めと終わりの日で期間を決める。null で「直近」の長さに戻す */
  pickDays: (days: Days | null) => void;
  openPull: (pull: PullRow) => void;
};
export const AppContext = createContext<App | null>(null);
export function useApp(): App {
  const app = useContext(AppContext);
  if (app === null) throw new Error('AppContext の外では使えない');
  return app;
}
/** PR を 1 本ずつ見せる画面で使う。公開向けのレポートでは、その画面を選べない */
export function useRows(): Rows {
  const { rows } = useApp().screen;
  if (rows === null) throw new Error('公開向けのレポートには、PR が 1 本ずつは入っていない');
  return rows;
}

const last = (name: string): string => name.split('/')[1] ?? name;
/** リポジトリの短い名前。持ち主だけが違うものがあれば、全部を出す */
export function shortName(repo: string, all: readonly { name: string }[]): string {
  return all.filter(({ name }) => last(name) === last(repo)).length > 1 ? repo : last(repo);
}
/** まとめのページでだけ、どのリポジトリのものかを言う */
export function useRepoName(): (repo: string) => string {
  const { screen, links } = useApp();
  return (repo) => (screen.repo === null ? shortName(repo, links.repos) : '');
}
/** グラフに印を付ける出来事。まとめのページでは、どのリポジトリのものかも言う */
export function useHappened(): Happened[] {
  const { screen } = useApp();
  return happenedBy(screen.events ?? [], screen, useRepoName());
}
