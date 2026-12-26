/** 書き出してある HTML の節から、題名や分類を読む。 */
import { OTHER } from '../plugin.ts';

const page = document.querySelector('#report');
export const body = page?.querySelector('.whole') ?? null;
export const sections = new Map(
  [...(body?.querySelectorAll<HTMLElement>('[data-section]') ?? [])].map((el) => [
    el.dataset['section'] ?? '',
    el,
  ]),
);

export const hasSection = (plugin: string): boolean => sections.has(plugin);
/** 「全部」の中の、その節 */
export const hrefOf = (plugin: string): string => `#section-${plugin}`;
export const groupOfSection = (plugin: string): string =>
  sections.get(plugin)?.dataset['group'] ?? OTHER;
export const leadOfSection = (plugin: string): string | undefined =>
  sections.get(plugin)?.querySelector('h2 + .najimu-feedback-muted')?.textContent ?? undefined;
export const titleOfSection = (plugin: string): string =>
  sections.get(plugin)?.dataset['title'] ?? plugin;

/** 節の中身の写し。見出しは、置く側が付ける */
export function copyOf(plugin: string): Node[] {
  const own = sections.get(plugin)?.firstElementChild ?? null;
  if (own === null) return [document.createTextNode('いまは出すものが無い')];
  const copy = document.importNode(own, true);
  copy.firstElementChild?.remove();
  return [copy];
}
