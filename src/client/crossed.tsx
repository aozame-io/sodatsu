/** 見張りの線を越えた数字。開いてすぐ目に入るように、「概要」の先頭に置く。 */
import { Notice } from '@najimu/ui/preact';

import { useApp, useRepoName } from './context.ts';

export function Crossed() {
  const { crossed = [] } = useApp().screen;
  const nameOf = useRepoName();
  if (crossed.length === 0) return null;
  return (
    <Notice
      tone={crossed.some(({ tone }) => tone === 'bad') ? 'danger' : 'warning'}
      title="見張っている数字"
    >
      {crossed.map(({ repo, text }) => (
        <div key={`${repo} ${text}`}>
          {repo === undefined ? '' : `${nameOf(repo)}: `}
          {text}
        </div>
      ))}
    </Notice>
  );
}
