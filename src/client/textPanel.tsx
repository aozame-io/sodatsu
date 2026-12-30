/** 文章のパネル。書いた人の文字を HTML として入れず、部品に組み直して出す。 */
import { Code, CodeBlock, Heading, Link, Muted, Stack } from '@najimu/ui/preact';

import { type Block, blocksOf, type Word } from '../bi/words.ts';

function One({ word }: { word: Word }) {
  const { type, text } = word;
  if (type === 'strong') return <strong>{text}</strong>;
  if (type === 'code') return <Code>{text}</Code>;
  if (type === 'text') return <>{text}</>;
  return word.href.startsWith('#') ? (
    <Link href={word.href}>{text}</Link>
  ) : (
    <Link href={word.href} target="_blank" rel="noopener">
      {text}
    </Link>
  );
}
function Words({ words }: { words: readonly Word[] }) {
  return (
    <>
      {words.map((word, i) => (
        // oxlint-disable-next-line react/no-array-index-key -- 書いた順のまま出すだけで、並べ替えない
        <One key={i} word={word} />
      ))}
    </>
  );
}
function Lines({ lines }: { lines: readonly (readonly Word[])[] }) {
  return (
    <>
      {lines.map((words, i) => (
        // oxlint-disable-next-line react/no-array-index-key -- 書いた順のまま出すだけで、並べ替えない
        <span key={i} class="line">
          <Words words={words} />
        </span>
      ))}
    </>
  );
}

function Part({ block }: { block: Block }) {
  if (block.type === 'heading')
    // ページとボードの見出しの下に入るので、いつも 3 段目
    return (
      <Heading level={3}>
        <Words words={block.words} />
      </Heading>
    );
  if (block.type === 'code') return <CodeBlock label="コード">{block.text}</CodeBlock>;
  if (block.type === 'bullets' || block.type === 'numbers') {
    const items = block.items.map((words, i) => (
      // oxlint-disable-next-line react/no-array-index-key -- 書いた順のまま出すだけで、並べ替えない
      <li key={i}>
        <Words words={words} />
      </li>
    ));
    return block.type === 'bullets' ? <ul>{items}</ul> : <ol>{items}</ol>;
  }
  const lines = <Lines lines={block.lines} />;
  return block.type === 'quote' ? (
    <blockquote>
      <Muted>{lines}</Muted>
    </blockquote>
  ) : (
    <p>{lines}</p>
  );
}

export function TextPanel({ text }: { text: string }) {
  const blocks = blocksOf(text);
  if (blocks.length === 0) return <Muted>まだ何も書いていない</Muted>;
  return (
    <Stack gap="s">
      {blocks.map((block, i) => (
        // oxlint-disable-next-line react/no-array-index-key -- 書いた順のまま出すだけで、並べ替えない
        <Part key={i} block={block} />
      ))}
    </Stack>
  );
}
