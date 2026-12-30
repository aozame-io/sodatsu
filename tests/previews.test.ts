/** PR のプレビューで、どれを載せるか */
import { expect, test } from 'bun:test';

import { comment, isPlaced, previewsOf } from '../scripts/previews.ts';
import type { Json } from '../src/json.ts';

const US = 'acme/web';
const pull = (number: number, from: string | null = US): Json => ({
  number,
  head: { ref: `work-${number}`, repo: from === null ? null : { full_name: from } },
});
const artifact = (id: number, pr: number, more: Json = {}): Json => ({
  id,
  name: `preview-${pr}`,
  expired: false,
  created_at: `2026-01-01T00:00:0${id}Z`,
  workflow_run: {
    repository_id: 1,
    head_repository_id: 1,
    head_branch: `work-${pr}`,
    head_sha: `sha-${id}`,
  },
  ...more,
});

test('開いている PR ごとに、一番新しいものを載せる。閉じた PR の分は載せない', () => {
  const artifacts = [artifact(2, 7), artifact(3, 7), artifact(4, 8), artifact(5, 9)];
  expect(previewsOf([pull(7), pull(8)], artifacts, US)).toEqual([
    { pr: 8, artifact: 4, sha: 'sha-4' },
    { pr: 7, artifact: 3, sha: 'sha-3' },
  ]);
});

test('フォークから来たものは載せない', () => {
  const run = { repository_id: 1, head_repository_id: 2, head_branch: 'work-7', head_sha: 'bad' };
  // フォークが、開いている PR と同じ名前と同じブランチで上げた
  const forged = artifact(9, 7, { workflow_run: run });
  expect(previewsOf([pull(7)], [forged], US)).toEqual([]);
  expect(previewsOf([pull(7)], [artifact(1, 7), forged], US)).toEqual([
    { pr: 7, artifact: 1, sha: 'sha-1' },
  ]);
  expect(previewsOf([pull(7, 'other/web'), pull(8, null)], [artifact(1, 7)], US)).toEqual([]);
});

test('期限の切れたものと、別のブランチの実行が上げたものは使わない', () => {
  const other = artifact(3, 7, {
    workflow_run: { repository_id: 1, head_repository_id: 1, head_branch: 'x', head_sha: 'x' },
  });
  expect(previewsOf([pull(7)], [artifact(2, 7, { expired: true }), other], US)).toEqual([]);
});

test('コメントに、その PR の場所とコミットを書く', () => {
  const text = comment({ pr: 7, artifact: 1, sha: 'abc' });
  expect(text).toContain('/sodatsu/pr/7/)');
  expect(text).toContain('/sodatsu/pr/7/catalog/)');
  expect(text).toContain('abc の時点');
});

test('HTML と、部品カタログが読むファイルだけを載せる', () => {
  const paths = ['index.html', 'public/index.html', 'catalog/index.html', 'catalog/assets/a-1.js'];
  expect(paths.filter(isPlaced)).toEqual(paths);
  const others = ['summary.json', 'x.js', 'catalog/run.sh', 'public/catalog/a.js', 'catalog/.js'];
  expect(others.filter(isPlaced)).toEqual([]);
});
