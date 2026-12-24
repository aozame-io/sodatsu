/** 試作の分析を、soroe のデータで動かす設定。`bun src/cli.ts build --config examples/lab.config.ts` */
import { defineConfig } from '../src/index.ts';
import { collisions } from './lab/collisions.ts';
import { firstPassWhy } from './lab/first-pass.ts';
import { openPulls } from './lab/open-pulls.ts';
import { stalls } from './lab/stalls.ts';

export default defineConfig({
  audience: 'internal',
  tz: 9,
  repos: [{ repo: 'aozame-io/soroe', ci: 'ci.yml', humanMergeLabel: 'release' }],
  plugins: [firstPassWhy, collisions, stalls, openPulls],
});
