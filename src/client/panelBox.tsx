/** ボードに置いたパネルの中身を包む。 */
import { Muted } from '@najimu/ui/preact';
import type { ComponentChildren } from 'preact';

import { spanName } from '../view/term.ts';
import type { PanelPlace } from '../view/view.ts';
import { shortName } from './context.ts';

type Props = {
  panel: PanelPlace;
  repos: readonly { name: string }[];
  children: ComponentChildren;
};
/** 題名の下に、このパネルだけの期間とリポジトリを書く。ページの期間と違うことに気づけるように */
export function PanelBox({ panel: { hours, repo }, repos, children }: Props) {
  const own = [
    ...(repo === undefined ? [] : [shortName(repo, repos)]),
    ...(hours === undefined ? [] : [`いつも直近${spanName(hours)}`]),
  ];
  return (
    <div class="panel">
      {own.length === 0 ? null : <Muted>{own.join('、')}</Muted>}
      {children}
    </div>
  );
}
