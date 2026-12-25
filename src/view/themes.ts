/** 「めくる」の並べ方。同じ分類の変化を 1 枚にまとめる。待ちとリードタイムのように、同じことを別の数字で言うものが多い。 */
import type { Finding } from '../plugin.ts';
import { type Compared, compareAll } from './metrics.ts';
import { ROLES } from './roles.ts';
import type { Screen } from './screen.ts';
import type { View } from './view.ts';

export type Theme = {
  group: string;
  /** 動いた数字。大きい順。1 つ目が見出しになる */
  moved: Compared[];
  /** 画面の数字に無い気づき */
  others: Finding[];
};
export type Themes = { list: Theme[]; still: Compared[]; bad: number; good: number };

/** 立場で先に見る分類、悪くなったものがある分類、変化の大きい分類の順 */
export function themesOf(screen: Screen, view: View): Themes {
  const all = compareAll(screen, view.hours, view.limits);
  const moved = all.filter(({ finding }) => finding !== null && finding.tone !== 'thin');
  // 画面に無い気づきは、レポートと同じ長さで比べているときだけ出せる
  const others = view.hours === screen.choices.hours ? screen.findings : [];
  const names = [
    ...new Set([...moved.map(({ metric }) => metric.group), ...others.map(({ group }) => group)]),
  ];
  const first: readonly string[] = view.role === null ? [] : ROLES[view.role].groups;
  const place = (group: string): number =>
    first.includes(group) ? first.indexOf(group) : first.length;
  const isBad = ({ moved: numbers, others: said }: Theme): boolean =>
    [...numbers.map(({ finding }) => finding), ...said].some((finding) => finding?.tone === 'bad');
  const list = names
    .map((group) => ({
      group,
      moved: moved.filter(({ metric }) => metric.group === group),
      others: others.filter((finding) => finding.group === group),
    }))
    .toSorted(
      (a, b) =>
        place(a.group) - place(b.group) ||
        Number(isBad(b)) - Number(isBad(a)) ||
        (b.moved[0]?.size ?? 0) - (a.moved[0]?.size ?? 0),
    );
  const count = (tone: Finding['tone']): number =>
    [...moved.map(({ finding }) => finding), ...others].filter((finding) => finding?.tone === tone)
      .length;
  return {
    list,
    still: all.filter((item) => !moved.includes(item)),
    bad: count('bad'),
    good: count('good'),
  };
}
