/** 全部の指標。書き出すときに HTML にしてあるものを、画面の中に移して見せる。 */
import { PlugIcon } from '@soroe/icons/preact';
import { useLayoutEffect, useRef } from 'preact/hooks';

import { sections, body } from './sections.ts';

const tip = document.querySelector('#tip');
/** 節の見出しに付いているアイコンの写し */
export function SectionIcon({ plugin }: { plugin: string }) {
  const icon = sections.get(plugin)?.querySelector('h2 > svg');
  if (icon === null || icon === undefined) return <PlugIcon />;
  const given = Object.fromEntries([...icon.attributes].map(({ name, value }) => [name, value]));
  // oxlint-disable-next-line react/no-danger -- このページに書き出してある SVG の写し
  return <svg {...given} dangerouslySetInnerHTML={{ __html: icon.innerHTML }} />;
}

export function Whole({ hash }: { hash: string }) {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const { current } = box;
    if (body !== null) current?.append(...body.children);
    return () => body?.append(...(current?.children ?? []));
  }, []);
  // 節を指すリンクで来たら、移し終えてからそこまで送る
  useLayoutEffect(() => {
    if (hash.startsWith('#section-'))
      document.querySelector(`#${CSS.escape(hash.slice(1))}`)?.scrollIntoView();
  }, [hash]);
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
