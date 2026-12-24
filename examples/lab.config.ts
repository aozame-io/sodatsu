/** 試作の分析を、soroe のデータで動かす設定。`bun src/cli.ts build --config examples/lab.config.ts` */
import { defineConfig } from '../src/index.ts';
import { aiWork } from './lab/ai-work.ts';
import { codeChanges } from './lab/changes.ts';
import { collisions } from './lab/collisions.ts';
import { firstPassWhy } from './lab/first-pass.ts';
import { authors, byLabel } from './lab/groups.ts';
import { issues } from './lab/issues.ts';
import { openPulls } from './lab/open-pulls.ts';
import { releaseContents } from './lab/releases.ts';
import { stalls } from './lab/stalls.ts';

/** soroe の履歴つきのクローン。あれば、すぐ書き直された行も数える */
const clone = process.env['SOROE_CLONE'];

/** どのラベルを、どのツールとモデルに読むか。コミットに記録も署名も無いときだけ使う */
const labels = {
  tools: { 'ai:claude-code': 'Claude Code', 'ai:codex': 'Codex' },
  models: { 'model:opus-5.6': 'Claude Opus 5.6', 'model:fable-5.2': 'Claude Fable 5.2' },
};

/** ラベルごとの表の分け方 */
const groups = {
  種類: { bug: '直し', enhancement: '機能', dependencies: '依存関係' },
  リリース: { release: '正式版', prerelease: 'プレリリース' },
  'AI のツール': labels.tools,
  'AI のモデル': labels.models,
};

export default defineConfig({
  audience: 'internal',
  tz: 9,
  repos: [
    { repo: 'aozame-io/soroe', ci: 'ci.yml', humanMergeLabel: 'release', ...(clone === undefined ? {} : { clone }) },
    'aozame-io/sodatsu',
  ],
  plugins: [aiWork(labels), firstPassWhy, collisions, stalls, openPulls, codeChanges, releaseContents, issues, byLabel(groups), authors],
});
