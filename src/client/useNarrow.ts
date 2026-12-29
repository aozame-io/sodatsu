/** 画面がスマホの幅か。 */
import { useEffect, useState } from 'preact/hooks';

/** 左の一覧が横に残る幅でも、表の列が全部は入らない */
const NARROW = '(width <= 760px)';

export function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(() => matchMedia(NARROW).matches);
  useEffect(() => {
    const query = matchMedia(NARROW);
    const follow = (): void => setNarrow(query.matches);
    follow();
    query.addEventListener('change', follow);
    return () => query.removeEventListener('change', follow);
  }, []);
  return narrow;
}
