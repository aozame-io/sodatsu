// @aozame/dev-tools/knip は `lint` という scripts が無いリポジトリのためのものなので、読み込まない
export default {
  entry: [
    // 配るもの。package.json の exports と bin は dist を指すので、元のファイルを書く
    'src/{index,ui,icons,cli,record}.ts',
    'src/client/main.tsx',
    // Cloudflare Workers で動く
    'src/live/worker.ts',
    'examples/*.config.ts',
    // 部品カタログ。soroe が読む
    'soroe.config.ts',
    'catalog/{preview,*.stories}.tsx',
    // ワークフローから動かす
    'scripts/*.ts',
    // `bun fmt` が読む
    'oxfmt.config.ts',
    // `dev-tools conventions` が読む
    'dev-tools.config.ts',
  ],
};
