/** soroe のレポートに、PR のリスクを足す設定。`bun src/cli.ts build --config examples/soroe.config.ts` */
import { defineConfig, standard } from '../src/index.ts';
import { prRisk } from './pr-risk.ts';

/** soroe の「レビューの手引き」のコメント。項目ごとの点の表があり、PR の点は一番高い項目の点 */
export function readSoroe(comment: string): number | null {
  if (!comment.includes('<!-- soroe-review-notes -->')) return null;
  const scores = [...comment.matchAll(/^\| \S+ [高中低] \*\*(\d(?:\.\d+)?)\*\* \|/gmu)].map((row) => Number(row[1]));
  return scores.length === 0 ? null : Math.max(...scores);
}

export default defineConfig({
  tz: 9,
  repos: [{ repo: 'aozame-io/soroe', ci: 'ci.yml', humanMergeLabel: 'release' }],
  plugins: [prRisk({ read: readSoroe, high: 0.5, middle: 0.25 }), ...standard()],
  publish: ['pr-risk'],
});
