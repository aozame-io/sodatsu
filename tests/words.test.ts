/** 文章のパネル。 */
import { expect, test } from 'bun:test';

import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';

import { blocksOf, wordsOf } from '../src/bi/words.ts';
import { TextPanel } from '../src/client/textPanel.tsx';

test('文章のパネルは、HTML も危ないリンクも動かさない', () => {
  const page = renderToString(
    h(TextPanel, { text: '# 題\n<img src=x onerror=1>\n[押す](javascript:alert(1))\n- **太い**' }),
  );
  expect(page).toContain('&lt;img');
  expect(page).not.toContain('href');
  expect(page).toContain('<strong>太い</strong>');
  expect(wordsOf('見て https://example.com/a。')).toEqual([
    { type: 'text', text: '見て ' },
    { type: 'link', text: 'https://example.com/a', href: 'https://example.com/a' },
    { type: 'text', text: '。' },
  ]);
  expect(blocksOf('```\n# 中\n```')).toEqual([{ type: 'code', text: '# 中' }]);
});
