/** 画面がスマホの幅か。 */
import { useEffect, useState } from 'preact/hooks';

/** Najimu が左の一覧をメニューにしまう幅と同じ */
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
