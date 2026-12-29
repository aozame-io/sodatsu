/** タグの数え方を、公開リポジトリで確かめるための設定（確かめたら消す） */
import { defineConfig, releaseContents } from '../src/index.ts';

export default defineConfig({
  audience: 'internal',
  tz: 0,
  repos: [process.env['TARGET'] ?? ''],
  maxPulls: 60,
  maxRows: 20_000,
  plugins: [releaseContents],
});
