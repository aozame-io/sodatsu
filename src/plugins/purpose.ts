/** 何のための PR かを、決まった規則で見分ける。手がかりと一緒に返し、決められないものは「その他」のまま残す。 */
import type { Pull } from '../github/pulls.ts';
import type { RepoOptions } from '../github/repo.ts';
import { type Category, categoryOf, defaultCategories, GENERATED, TESTS } from '../rules.ts';

export const REST = 'その他';
const FEATURE = '新しい機能';
const FIX = '直し';
const CARE = '保守と改善';
const DOC = 'ドキュメント';
export const PURPOSES = [FEATURE, FIX, CARE, DOC];

/** 観点を、何のための仕事かにまとめる。無いものは REST */
const VIEWPOINTS: Readonly<Record<string, string>> = {
  機能: FEATURE,
  '見た目・UI': FEATURE,
  アクセシビリティ: FEATURE,
  多言語: FEATURE,
  不具合の直し: FIX,
  セキュリティ: FIX,
  速さ: CARE,
  テスト: CARE,
  '設定・CI': CARE,
  整理: CARE,
  リリース: CARE,
  計測: CARE,
  依存関係: CARE,
  ドキュメント: DOC,
};

/** ラベルやブランチの名前に、単語としてあれば決まるもの */
const WORDS: ReadonlyMap<string, string> = new Map(
  (
    [
      [FEATURE, 'feature features feat enhancement'],
      [FIX, 'bug bugs bugfix fix fixes hotfix regression security'],
      [CARE, 'chore refactor refactoring maintenance internal dependencies deps ci test tests testing perf performance cleanup build'],
      [DOC, 'doc docs documentation'],
    ] as const
  ).flatMap(([purpose, words]) => words.split(' ').map((word) => [word, purpose] as const)),
);
/** 直しかどうかの話ではあるが、そうだとは言っていないラベル（not a bug、needs tests など） */
const UNSURE = /\b(?:not|no|non|needs?|missing|requires?|without|awaiting|waiting|wontfix)\b/i;

/**
 * 題名の書き出しの動詞。Update や Remove のように、どれにもなるものは入れない。
 * Add と Support も入れない。公開リポジトリで比べると、直しや設定にも多く使われていて、半分ほどしか当たらなかった
 */
const VERBS: readonly (readonly [RegExp, string])[] = [
  [/^(?:hot)?fix(?:e[sd]|ing)?\b/i, FIX],
  [/^(?:refactor(?:s|ed|ing)?|clean(?:s|ed|ing)?[ -]?up|simplif(?:y|ies|ied)|renam(?:es?|ed|ing)|bump(?:s|ed|ing)?|upgrad(?:es?|ed|ing)|optimi[sz](?:es?|ed|ing)|releas(?:es?|ing)|version packages)\b/i, CARE],
  [/^document(?:s|ed|ing)?\b/i, DOC],
  [/(?:不具合|バグ).*(?:修正|直)/, FIX],
];
/** 設定、CI、依存関係だけのファイル */
const CONFIG = /^(?:\.github|\.circleci|\.changeset|\.husky|\.vscode)\/|(?:^|\/)(?:package\.json|tsconfig[^/]*\.json|\.[^/]+|[^/]+\.config\.[cm]?[jt]s|renovate\.json5?|go\.mod|Cargo\.toml|Gemfile|requirements[^/]*\.txt)$/;
/** 版を上げるたびに書き足すもの。文章を直したわけではない */
const HISTORY = /(?:^|\/)(?:CHANGELOG|HISTORY|RELEASES?)[^/]*$/i;
const TEXT = /\.(?:md|mdx|rst|adoc)$/i;

/** by は、決め手になった手がかりの種類。detail は、その中身 */
export type Verdict = { purpose: string; by: (typeof CLUES)[number]; detail: string };
type Clued = Pick<Pull, 'title' | 'labels' | 'viewpoint' | 'files' | 'branch'>;

/** 言っていることが 1 つにそろっているときだけ決める */
function agreed(found: readonly (readonly [detail: string, purpose: string])[]): Omit<Verdict, 'by'> | null {
  const [first] = found;
  if (first === undefined || found.some(([, purpose]) => purpose !== first[1])) return null;
  return { detail: first[0], purpose: first[1] };
}

export function byLabels(labels: readonly string[]): Omit<Verdict, 'by'> | null {
  return agreed(
    labels
      .filter((label) => !UNSURE.test(label.replaceAll(/[-_/]/g, ' ')))
      .flatMap((label) =>
        label
          .toLowerCase()
          .split(/[^a-z]+/)
          .flatMap((word) => {
            const purpose = WORDS.get(word);
            return purpose === undefined ? [] : [[label, purpose] as const];
          }),
      ),
  );
}

/** 変えたファイルが、全部ドキュメントか、全部テスト・設定・生成物のとき */
export function byFiles(files: Clued['files'], categories: readonly Category[]): Omit<Verdict, 'by'> | null {
  const kinds = files.map(({ name }) => {
    const category = categoryOf(name, categories);
    if (category === GENERATED || category === TESTS || CONFIG.test(name) || HISTORY.test(name)) return CARE;
    // docs/ や website/ には、サイトを動かすコードも入っている。文章のファイルだけを見る
    return TEXT.test(name) ? DOC : REST;
  });
  if (kinds.length === 0 || kinds.includes(REST)) return null;
  // changeset などが付いていても、文章を変えていればドキュメント
  return kinds.includes(DOC)
    ? { detail: '文章だけ', purpose: DOC }
    : { detail: 'テスト、設定、生成物だけ', purpose: CARE };
}

export function byBranch(branch: string): Omit<Verdict, 'by'> | null {
  if (/^(?:dependabot|renovate|changeset-release)\//.test(branch)) return { detail: branch.split('/')[0] ?? '', purpose: CARE };
  // `alice/fix-login` のように、名前の後に来ることもある
  const [, head = '', next] = /^([a-z]+)(?:$|[-_/])(?:([a-z]+)(?:$|[-_/]))?/i.exec(branch) ?? [];
  for (const word of [head, branch.startsWith(`${head}/`) ? next : undefined]) {
    const purpose = WORDS.get(word?.toLowerCase() ?? '');
    if (word !== undefined && purpose !== undefined) return { detail: word, purpose };
  }
  return null;
}

export function byWords(title: string): Omit<Verdict, 'by'> | null {
  // `[parser] Fix …` や `parser: fix …` の、場所の部分を外す
  const text = title.trim().replace(/^(?:\[[^\]]*\]|[\w@/.-]+:)\s*/, '');
  for (const [pattern, purpose] of VERBS) {
    const detail = pattern.exec(text)?.[0];
    if (detail !== undefined) return { detail, purpose };
  }
  return null;
}

/**
 * 上から順に当てる。題名の印、PR のラベル、ブランチの名前、閉じる Issue のラベル、変えたファイル、題名の動詞。
 * 設定やテストだけを変えた「Fix …」のように、ファイルと動詞が食い違えば決めない。
 * closing は、この PR が閉じる Issue のラベル
 */
export function judge(
  pr: Clued,
  closing: readonly string[],
  categories: readonly Category[] = defaultCategories,
): Verdict {
  const mark = VIEWPOINTS[pr.viewpoint];
  if (mark !== undefined) return { purpose: mark, by: '題名の印', detail: pr.viewpoint };
  const label = byLabels(pr.labels);
  if (label !== null) return { ...label, by: 'ラベル' };
  const branch = byBranch(pr.branch);
  if (branch !== null) return { ...branch, by: 'ブランチの名前' };
  const issue = byLabels(closing);
  if (issue !== null) return { ...issue, by: '閉じる Issue のラベル' };
  const [files, words] = [byFiles(pr.files, categories), byWords(pr.title)];
  // 文章だけの変更は、「Fix typo」でもドキュメント
  if (files !== null && (files.purpose === DOC || words === null || words.purpose === files.purpose))
    return { ...files, by: '変えたファイル' };
  if (files !== null && words !== null)
    return { purpose: REST, by: '手がかりが食い違う', detail: `${files.detail} と ${words.detail}` };
  if (words !== null) return { ...words, by: '題名の動詞' };
  return { purpose: REST, by: '手がかりが無い', detail: '' };
}

/** 手がかりを表に並べる順。judge が当てる順と同じで、最後の 2 つは決められなかったもの */
export const CLUES = [
  '題名の印',
  'ラベル',
  'ブランチの名前',
  '閉じる Issue のラベル',
  '変えたファイル',
  '題名の動詞',
  '手がかりが食い違う',
  '手がかりが無い',
] as const;

/** 色で見分けられるのは、REST を入れて 8 つまで */
export const MOST = 7;
/** 設定の分け方。上から順に当てる */
export const byOwn = (pr: Clued, own: NonNullable<RepoOptions['investments']>): string =>
  own
    .slice(0, MOST)
    .find(({ labels = [], title }) => labels.some((label) => pr.labels.includes(label)) || title?.test(pr.title) === true)
    ?.name ?? REST;
