/**
 * GitHub Pages に出すものをそろえる。pages.yml が main のコードで動かす。依存は入れずに動く。
 *
 *   bun scripts/pages.ts assemble <フォルダ>   開いている PR のプレビューを <フォルダ>/pr/<番号>/ に置く
 *   bun scripts/pages.ts comment <フォルダ>    置いたプレビューの場所を PR に書く
 */
import { copyFile, mkdir, mkdtemp, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';

import { type Json, list, num, rec, str } from '../src/json.ts';
import { comment, isPlaced, MARK, type Preview, previewsOf, top } from './previews.ts';

const [task, out] = process.argv.slice(2);
const repository = process.env['GITHUB_REPOSITORY'];
if (out === undefined || repository === undefined)
  throw new Error('フォルダと GITHUB_REPOSITORY が要る');

/** 続きのページも読む。key は、一覧が入っている名前 */
async function read(path: string, key?: string, page = 1): Promise<Json[]> {
  const url = `repos/${repository}/${path}${path.includes('?') ? '&' : '?'}per_page=100&page=${page}`;
  const got: unknown = await Bun.$`gh api ${url}`.json();
  const rows = list(key === undefined ? got : rec(got)[key]);
  return rows.length < 100 ? rows : [...rows, ...(await read(path, key, page + 1))];
}

/** 上がったものから、画面に要るふつうのファイルだけを写す。リンクなどは載せない */
async function place(to: string, { pr, artifact }: Preview): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'sodatsu-preview-'));
  const zip = join(dir, 'preview.zip');
  const files = join(dir, 'files');
  await Bun.$`gh api repos/${repository}/actions/artifacts/${artifact}/zip > ${zip}`;
  await Bun.$`unzip -q ${zip} -d ${files}`;
  const found = await readdir(files, { recursive: true, withFileTypes: true });
  await Promise.all(
    found
      .filter((file) => file.isFile())
      .map((file) => relative(files, join(file.parentPath, file.name)))
      .filter(isPlaced)
      .map(async (path) => {
        const from = join(files, path);
        const target = join(to, 'pr', String(pr), path);
        await mkdir(dirname(target), { recursive: true });
        await copyFile(from, target);
      }),
  );
}

async function assemble(to: string, name: string): Promise<void> {
  const [open, artifacts] = await Promise.all([
    read('pulls?state=open'),
    read('actions/artifacts', 'artifacts'),
  ]);
  const chosen = previewsOf(open, artifacts, name);
  await Promise.all(chosen.map((one) => place(to, one)));
  await writeFile(join(to, 'index.html'), top(chosen));
  // 出した後に push されたものを「出た」と書かないように、載せたものを控えておく
  await writeFile(join(to, 'previews.json'), JSON.stringify(chosen));
  console.log(`載せた PR: ${chosen.map(({ pr }) => pr).join('、') || 'なし'}`);
}

async function tell(preview: Preview): Promise<void> {
  const body = comment(preview);
  const comments = await read(`issues/${preview.pr}/comments`);
  const mine = comments.find(
    (one) =>
      str(rec(one['user']), 'login') === 'github-actions[bot]' && str(one, 'body').startsWith(MARK),
  );
  if (mine === undefined)
    await Bun.$`gh api repos/${repository}/issues/${preview.pr}/comments -f body=${body}`.quiet();
  else if (str(mine, 'body') !== body)
    await Bun.$`gh api -X PATCH repos/${repository}/issues/comments/${num(mine, 'id')} -f body=${body}`.quiet();
}

if (task === 'assemble') await assemble(out, repository);
else if (task === 'comment') {
  const placed: unknown = await Bun.file(join(out, 'previews.json')).json();
  await Promise.all(
    list(placed).map((one) =>
      tell({ pr: num(one, 'pr'), artifact: num(one, 'artifact'), sha: str(one, 'sha') }),
    ),
  );
} else throw new Error('assemble か comment を書く');
