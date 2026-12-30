/** PR のプレビューのうち、GitHub の答えから「どれを載せ、何を書くか」を決めるところ。読み書きは scripts/pages.ts がする。 */
import { type Json, num, rec, str } from '../src/json.ts';

const SITE = 'https://aozame-io.github.io/sodatsu/';
/** 自分のコメントを見分ける印 */
export const MARK = '<!-- sodatsu:preview -->';
/** 1 つで 10 MB ほど（うち部品カタログが 3 MB）。GitHub Pages は全部で 1 GB まで */
const MOST = 50;

export type Preview = { pr: number; artifact: number; sha: string };

/** 載せるファイルか。レポートは HTML だけで動く。部品カタログ（catalog/）は、ほかのファイルも読む */
export const isPlaced = (path: string): boolean =>
  path.endsWith('.html') || /^catalog\/.+\.(?:js|css|json|woff2)$/u.test(path);

/** 名前は preview.yml と同じ */
const artifactName = (pr: number): string => `preview-${pr}`;

/**
 * 開いている PR ごとに、載せるものを 1 つ選ぶ。閉じた PR は入らないので、次に出したときに消える。
 * フォークの PR も同じ名前のものを上げられる。このリポジトリのブランチの実行が上げたものだけを使う。
 */
export function previewsOf(
  open: readonly Json[],
  artifacts: readonly Json[],
  repository: string,
): Preview[] {
  return open
    .filter(({ head }) => str(rec(rec(head)['repo']), 'full_name') === repository)
    .toSorted((a, b) => num(b, 'number') - num(a, 'number'))
    .slice(0, MOST)
    .flatMap((pull) => {
      const pr = num(pull, 'number');
      const branch = str(rec(pull['head']), 'ref');
      const newest = artifacts
        .filter((one) => {
          const run = rec(one['workflow_run']);
          return (
            str(one, 'name') === artifactName(pr) &&
            one['expired'] === false &&
            num(run, 'repository_id') > 0 &&
            num(run, 'head_repository_id') === num(run, 'repository_id') &&
            str(run, 'head_branch') === branch
          );
        })
        .toSorted((a, b) => str(b, 'created_at').localeCompare(str(a, 'created_at')))[0];
      return newest === undefined
        ? []
        : [{ pr, artifact: num(newest, 'id'), sha: str(rec(newest['workflow_run']), 'head_sha') }];
    });
}

/** PR に書くコメント。同じコミットなら同じ文になるので、書き直しが要るかもこれで分かる */
export const comment = ({ pr, sha }: Preview): string =>
  [
    MARK,
    `**[この PR のレポートを開く](${SITE}pr/${pr}/)**（[公開向け](${SITE}pr/${pr}/public/)）`,
    '',
    `**[部品カタログを開く](${SITE}pr/${pr}/catalog/)**`,
    '',
    `見くらべる: [main](${SITE}main/)（[公開向け](${SITE}main/public/)、[部品カタログ](${SITE}main/catalog/)）`,
    '',
    `${sha} の時点。中身は作り物のデータ。push すると新しくなり、PR を閉じると消える。`,
  ].join('\n');

/** サイトの一番上のページ */
export const top = (previews: readonly Preview[]): string => `<!doctype html>
<html lang="ja">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<meta name="robots" content="noindex">
<title>sodatsu の見本</title>
<h1>sodatsu の見本</h1>
<p>作り物のデータで作ったレポート。</p>
<ul>
<li><a href="main/">main</a>（<a href="main/public/">公開向け</a>、<a href="main/catalog/">部品カタログ</a>）</li>
${previews.map(({ pr }) => `<li><a href="pr/${pr}/">PR ${pr}</a>（<a href="pr/${pr}/public/">公開向け</a>、<a href="pr/${pr}/catalog/">部品カタログ</a>）</li>\n`).join('')}</ul>
</html>
`;
