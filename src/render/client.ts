/** 画面のプログラムとスタイル。配るものには固めて入れてあり、このリポジトリで動かすときは、その場で固める。 */
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const read = (path: string): Promise<string> => readFile(new URL(path, import.meta.url), 'utf8');

async function make(): Promise<string> {
  // Soroe UI のスタイルも一緒に出てくるが、html.ts が全部を入れているので使わない
  const made = await Bun.build({
    entrypoints: [fileURLToPath(new URL('../client/main.tsx', import.meta.url))],
    target: 'browser',
    minify: true,
  });
  return made.outputs.find(({ path }) => path.endsWith('.js'))?.text() ?? '';
}

let got: Promise<{ script: string; style: string }> | undefined;
export const client = (): Promise<{ script: string; style: string }> =>
  (got ??= (async () => {
    const [script, style] = await Promise.all([
      read('../client/main.js').catch(make),
      read('../client/app.css'),
    ]);
    // HTML の中に置いても、途中で閉じないようにする
    return { script: script.replaceAll('</script', String.raw`<\/script`), style };
  })());
