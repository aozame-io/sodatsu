/** 全部の指標。書き出すときに HTML にしてあるものを、画面の中に移して見せる。 */
import { useLayoutEffect, useRef } from 'preact/hooks';

const page = document.getElementById('report');
const tip = document.getElementById('tip');
const body = page?.querySelector('.whole') ?? null;
const sections = new Map(
  [...(body?.querySelectorAll<HTMLElement>('[data-section]') ?? [])].map((el) => [
    el.dataset['section'] ?? '',
    el,
  ]),
);

export const titleOfSection = (plugin: string): string =>
  sections.get(plugin)?.dataset['title'] ?? plugin;

/** 節の中身の写し。見出しは、置く側が付ける */
export function copyOf(plugin: string): Node[] {
  const copy = sections.get(plugin)?.firstElementChild?.cloneNode(true) as Element | undefined;
  if (copy === undefined) return [document.createTextNode('いまは出すものが無い')];
  copy.firstElementChild?.remove();
  return [copy];
}

export function Whole() {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (body !== null) box.current?.append(...body.children);
    return () => body?.append(...(box.current?.children ?? []));
  }, []);
  return <div class="whole" ref={box} />;
}

/** グラフの上に出る数字。どの画面からも使うので、いつも画面の中に置く */
export function Tip() {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (tip !== null) box.current?.append(tip);
  }, []);
  return <div ref={box} />;
}
