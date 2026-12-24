/** 試作の分析を、soroe のデータで動かす設定。`bun src/cli.ts build --config examples/lab.config.ts` */
import { defineConfig } from '../src/index.ts';
import { aiWork } from './lab/ai-work.ts';
import { collisions } from './lab/collisions.ts';
import { firstPassWhy } from './lab/first-pass.ts';
import { openPulls } from './lab/open-pulls.ts';
import { stalls } from './lab/stalls.ts';

/** どのラベルを、どのツールとモデルに読むか。コミットに記録も署名も無いときだけ使う */
const labels = {
  tools: { 'ai:claude-code': 'Claude Code', 'ai:codex': 'Codex' },
  models: { 'model:opus-5.6': 'Claude Opus 5.6', 'model:fable-5.2': 'Claude Fable 5.2' },
};

export default defineConfig({
  audience: 'internal',
  tz: 9,
  repos: [{ repo: 'aozame-io/soroe', ci: 'ci.yml', humanMergeLabel: 'release' }, 'aozame-io/sodatsu'],
  plugins: [aiWork(labels), firstPassWhy, collisions, stalls, openPulls],
});
