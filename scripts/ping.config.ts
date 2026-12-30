/** このリポジトリの Pages が開くかを確かめる設定。.github/workflows/ping.yml が使う。 */
import { defineConfig } from '../src/index.ts';

export default defineConfig({
  repos: [
    {
      repo: 'aozame-io/sodatsu',
      sites: [
        {
          name: 'プレビュー',
          url: 'https://aozame-io.github.io/sodatsu/main/',
          contains: '開発レポート',
        },
      ],
      files: { uptime: 'data/uptime.jsonl' },
    },
  ],
});
