/** 書き出してある HTML の節から、題名や分類を読む。 */
import { GROUPS, OTHER } from '../plugin.ts';

const page = document.querySelector('#report');
export const body = page?.querySelector('.whole') ?? null;
export const sections = new Map(
  [...(body?.querySelectorAll<HTMLElement>('[data-section]') ?? [])].map((el) => [
    el.dataset['section'] ?? '',
    el,
  ]),
);

export const hasSection = (plugin: string): boolean => sections.has(plugin);
/** 「指標」の中の、その節 */
export const hrefOf = (plugin: string): string => `#section-${plugin}`;
export const groupOfSection = (plugin: string): string =>
  sections.get(plugin)?.dataset['group'] ?? OTHER;
export const leadOfSection = (plugin: string): string | undefined =>
  sections.get(plugin)?.querySelector('h2 + .najimu-feedback-muted')?.textContent ?? undefined;
export const titleOfSection = (plugin: string): string =>
  sections.get(plugin)?.dataset['title'] ?? plugin;

/** 選んだ長さ（時間）の中身だけを見せる */
export const showTerm = (root: ParentNode, hours: number): void =>
  root.querySelectorAll<HTMLElement>('[data-terms]').forEach((el) => {
    el.hidden = !(el.dataset['terms'] ?? '').split(' ').includes(String(hours));
  });

/** 節の中身の写し。見出しは、置く側が付ける */
export function copyOf(plugin: string, hours: number): Node[] {
  const own = sections.get(plugin)?.firstElementChild ?? null;
  if (own === null) return [document.createTextNode('いまは出すものが無い')];
  const copy = document.importNode(own, true);
  copy.firstElementChild?.remove();
  showTerm(copy, hours);
  return [copy];
}

const GROUP_ORDER: readonly string[] = GROUPS;
const rankOf = (group: string): number =>
  GROUP_ORDER.includes(group) ? GROUP_ORDER.indexOf(group) : GROUP_ORDER.length;
/** 分類と、その節へのリンク。付いてくる分類が先 */
export const contentsOf = (): [string, { title: string; href: string }[]][] =>
  [...Map.groupBy(sections.keys(), groupOfSection)]
    .toSorted(([a], [b]) => rankOf(a) - rankOf(b))
    .map(([group, names]) => [
      group,
      names.map((name) => ({ title: titleOfSection(name), href: hrefOf(name) })),
    ]);
