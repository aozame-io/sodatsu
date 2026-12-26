/** soroe のレポートに、PR のリスクを足す設定。`bun src/cli.ts build --config examples/soroe.config.ts` */
import { defineConfig, standard } from '../src/index.ts';
import { prRisk } from './prRisk.ts';
import type { Reading } from './risk.ts';

/**
 * soroe の「レビューの手引き」のコメント。項目ごとの点の表があり、PR の点は一番高い項目の点。
 * 見てほしいことは、その項目の最後の列（同じ点の項目が 2 つ以上あれば、先に書いてある方）
 */
export function readSoroe(comment: string): Reading | null {
  if (!comment.includes('<!-- soroe-review-notes -->')) return null;
  const items = [
    ...comment.matchAll(/^\| \S+ [高中低] \*\*(\d(?:\.\d+)?)\*\* \|(.*)\|\s*$/gmu),
  ].map((row) => {
    // 表の中の縦棒は \| と書いてある
    const look = (row[2] ?? '').split(/(?<!\\)\|/u).at(-1) ?? '';
    return {
      score: Number(row[1]),
      look: look
        .replaceAll(String.raw`\|`, '|')
        .replaceAll('`', '')
        .trim(),
    };
  });
  return items.reduce<Reading | null>(
    (top, item) => (top === null || item.score > top.score ? item : top),
    null,
  );
}

export default defineConfig({
  tz: 9,
  repos: [{ repo: 'aozame-io/soroe', ci: 'ci.yml', humanMergeLabel: 'release' }],
  plugins: [prRisk({ read: readSoroe, high: 0.5, middle: 0.25 }), ...standard()],
  publish: ['pr-risk'],
});
