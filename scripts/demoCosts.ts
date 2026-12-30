/** 作り物の、AI の費用の CSV。自分の表（設定の tables）の見本。demo.ts が使う。 */
import { writeFile } from 'node:fs/promises';

import type { OwnTable } from '../src/index.ts';

const DAY = 86_400_000;
export const costTable = (file: string): OwnTable => ({
  id: 'costs',
  title: 'AI の費用',
  about: '道具ごとの、1 日の費用。',
  file,
  columns: {
    date: { title: '日' },
    tool: { title: '道具' },
    cost: { title: '費用', unit: '円' },
  },
});

export async function demoCosts(file: string, now: number, days: number): Promise<void> {
  const rows = Array.from({ length: days }, (_, i) => {
    const date = new Date(now - (days - i) * DAY).toISOString().slice(0, 10);
    return [
      `${date},エディター,${600 + ((i * 131) % 500)}`,
      `${date},レビュー,${200 + ((i * 53) % 300)}`,
    ];
  });
  await writeFile(file, `date,tool,cost\n${rows.flat().join('\n')}\n`);
}
