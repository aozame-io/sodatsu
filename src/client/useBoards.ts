/** 見る人が作ったボードを、ブラウザの中（localStorage）に残す。 */
import { useEffect, useState } from 'preact/hooks';

import { type Boards, boardsText, NONE, readBoards } from '../view/boards.ts';
import type { Choices } from '../view/view.ts';
import { useApp } from './context.ts';

/** 読めない所で開いていれば null */
function readKept(key: string, choices: Choices): Boards | null {
  try {
    const text = localStorage.getItem(key);
    return text === null ? NONE : readBoards(JSON.parse(text), choices);
  } catch (error) {
    // 壊れた中身なら、無いものとして始める
    return error instanceof SyntaxError ? NONE : null;
  }
}

export function useBoards() {
  const { screen, links } = useApp();
  const { choices } = screen;
  const key = `sodatsu:boards:${screen.repo ?? links.repos.map(({ name }) => name).join(' ')}`;
  const [boards, setBoards] = useState(() => readKept(key, choices) ?? NONE);
  /** 残せているか。残せない所でも、開いている間は使える */
  const [isKept, setIsKept] = useState(() => readKept(key, choices) !== null);
  useEffect(() => {
    // 別のタブで変えたら、こちらも合わせる
    const follow = (event: StorageEvent): void => {
      if (event.key === key) setBoards(readKept(key, choices) ?? NONE);
    };
    addEventListener('storage', follow);
    return () => removeEventListener('storage', follow);
  }, [key, choices]);
  return {
    boards,
    isKept,
    change: (to: (now: Boards) => Boards): void => {
      // 別のタブが先に書いていても消さないよう、いま残っているものから変える
      const next = to((isKept ? readKept(key, choices) : null) ?? boards);
      setBoards(next);
      try {
        localStorage.setItem(key, boardsText(next));
        setIsKept(true);
      } catch {
        setIsKept(false);
      }
    },
  };
}
