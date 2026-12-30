/** いまの状況を読み続ける。見ていない間は読まない。 */
import { useEffect, useState } from 'preact/hooks';

import { EVERY, LIVE_PATH, type LiveAnswer } from '../live/state.ts';

/** 続けて読めないときは、間を倍にしていく。ここまで */
const LONGEST = 10 * EVERY;

/** 次に読むまでの時間。Worker が GitHub を読んだ少し後に読む。同じ時刻に集まらないように、人ごとにずらす */
export function pauseAfter({ at, now }: LiveAnswer, spread: number): number {
  const next = at === null ? EVERY / 4 : at + EVERY - now;
  return Math.min(Math.max(next, EVERY / 4), EVERY) + (0.1 + spread * 0.15) * EVERY;
}
export const pauseFailed = (times: number, spread: number): number =>
  Math.min(EVERY * 2 ** (times - 1), LONGEST) * (1 + spread / 4);

export type Live = {
  answer: LiveAnswer | null;
  /** 見る人の時計で、answer を受け取った時刻 */
  gotAt: number;
  /** 最後に読めなかった */
  failed: boolean;
};

export function useLive(): Live {
  const [live, setLive] = useState<Live>({ answer: null, gotAt: 0, failed: false });
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;
    let due = 0;
    let ended = false;
    const wait = (ms: number): void => {
      due = Date.now() + ms;
      if (!ended && !document.hidden) timer = setTimeout(() => void read(), ms);
    };
    const read = async (): Promise<void> => {
      try {
        const res = await fetch(LIVE_PATH, { signal: AbortSignal.timeout(EVERY / 4) });
        if (!res.ok) throw new Error(String(res.status));
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- 一緒に出した、同じ版の Worker が作ったもの
        const answer = (await res.json()) as LiveAnswer;
        failures = 0;
        if (!ended) setLive({ answer, gotAt: Date.now(), failed: false });
        wait(pauseAfter(answer, Math.random()));
      } catch {
        failures += 1;
        if (!ended) setLive((had) => ({ ...had, failed: true }));
        wait(pauseFailed(failures, Math.random()));
      }
    };
    const show = (): void => {
      clearTimeout(timer);
      if (!document.hidden) wait(Math.max(0, due - Date.now()));
    };
    void read();
    document.addEventListener('visibilitychange', show);
    return () => {
      ended = true;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', show);
    };
  }, []);
  return live;
}
