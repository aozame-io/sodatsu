import shared from '@aozame/dev-tools/knip';

export default {
  ...shared,
  entry: [
    // 配るもの。package.json の exports と bin は dist を指すので、元のファイルを書く
    'src/{index,ui,icons,cli,record}.ts',
    'src/client/main.tsx',
    'examples/*.config.ts',
    // `bun fmt` が読む
    'oxfmt.config.ts',
  ],
  // 公開する形で入れてから動かす、自分のコマンド（tests/package.ts）
  ignoreBinaries: ['sodatsu', 'sodatsu-ai-work'],
};
