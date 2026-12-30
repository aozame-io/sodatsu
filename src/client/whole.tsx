/** 指標: 書き出すときに HTML にしてあるものを、画面の中に移して見せる。 */
import { PlugIcon } from '@najimu/icons/preact';
import { Stack } from '@najimu/ui/preact';
import { useEffect, useLayoutEffect, useRef } from 'preact/hooks';

import { useApp } from './context.ts';
import { Head } from './head.tsx';
import { byDays } from './paceWords.ts';
import { body, openAt, sections, showTerm } from './sections.ts';
import { TermPicker } from './termPicker.tsx';

/** 節の見出しに付いているアイコンの写し */
export function SectionIcon({ plugin }: { plugin: string }) {
  const icon = sections.get(plugin)?.querySelector('h2 > svg');
  if (icon === null || icon === undefined) return <PlugIcon />;
  const given = Object.fromEntries([...icon.attributes].map(({ name, value }) => [name, value]));
  // oxlint-disable-next-line react/no-danger -- このページに書き出してある SVG の写し
  return <svg {...given} dangerouslySetInnerHTML={{ __html: icon.innerHTML }} />;
}

export function Whole({ hash }: { hash: string }) {
  const { screen, term } = useApp();
  const hours = term.hours ?? screen.choices.hours;
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const { current } = box;
    if (body !== null) current?.append(...body.children);
    return () => body?.append(...(current?.children ?? []));
  }, []);
  useLayoutEffect(() => {
    if (box.current !== null) showTerm(box.current, hours);
  }, [hours]);
  // 節を指すリンクで来たら、移し終えてから、開いてそこまで送る
  useLayoutEffect(() => {
    if (hash.startsWith('#section-')) openAt(hash);
  }, [hash]);
  // 来たあとにたたんだ節のリンクをもう一度押すと、hash は変わらない
  useEffect(() => {
    const again = (event: MouseEvent): void => {
      const link = event.target instanceof Element ? event.target.closest('a') : null;
      if (link?.hash.startsWith('#section-') === true && link.hash === location.hash)
        openAt(link.hash);
    };
    addEventListener('click', again);
    return () => removeEventListener('click', again);
  }, []);
  return (
    <Stack gap="xl">
      <Head
        title="指標"
        lead={
          term.hours === null
            ? byDays(hours)
            : `${term.name}と、${term.before}の数字。グラフは、期間を選んでも全期間。`
        }
      >
        <TermPicker />
      </Head>
      <div class="whole" ref={box} />
    </Stack>
  );
}
