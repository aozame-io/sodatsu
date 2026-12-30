/** 部品カタログ（catalog/）の設定。`bun run catalog` で手元に開く。 */
import { defineConfig } from '@soroe/soroe';

// 書き出すレポートと同じ書体（src/render/html.ts）
const FONTS =
  'https://fonts.googleapis.com/css2?family=Geist:wght@400..700&amp;family=Noto+Sans+JP:wght@400..700&amp;display=swap';

export default defineConfig({
  title: 'sodatsu の部品',
  renderer: 'preact',
  stories: ['catalog/**/*.stories.tsx'],
  // README などは載せない。GitHub で読める
  docs: [],
  preview: 'catalog/preview.tsx',
  storySort: { order: ['画面', ['ページ', '*'], 'ボード', ['ボード 1 枚', 'パネル', '*'], '共通'] },
  previewHead: `<link rel="stylesheet" href="${FONTS}">`,
  managerHead: '<meta name="robots" content="noindex">',
});
