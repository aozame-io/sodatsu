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
      [
        CARE,
        'chore refactor refactoring maintenance internal dependencies deps ci test tests testing perf performance cleanup build',
      ],
      [DOC, 'doc docs documentation'],
    ] as const
  ).flatMap(([purpose, words]) => words.split(' ').map((word) => [word, purpose] as const)),
);
/** 直しかどうかの話ではあるが、そうだとは言っていないラベル（not a bug、needs tests など） */
const UNSURE = /\b(?:not|no|non|needs?|missing|requires?|without|awaiting|waiting|wontfix)\b/iu;

/**
 * 題名の書き出しの動詞。Update や Remove のように、どれにもなるものは入れない。
 * Add と Support も入れない。公開リポジトリで比べると、直しや設定にも多く使われていて、半分ほどしか当たらなかった
 */
const VERBS: readonly (readonly [RegExp, string])[] = [
  [/^(?:hot)?fix(?:e[sd]|ing)?\b/iu, FIX],
  [
    /^(?:refactor(?:s|ed|ing)?|clean(?:s|ed|ing)?[ -]?up|simplif(?:y|ies|ied)|renam(?:es?|ed|ing)|bump(?:s|ed|ing)?|upgrad(?:es?|ed|ing)|optimi[sz](?:es?|ed|ing)|releas(?:es?|ing)|version packages)\b/iu,
    CARE,
  ],
  [/^document(?:s|ed|ing)?\b/iu, DOC],
  [/(?:不具合|バグ).*(?:修正|直)/u, FIX],
];
/** 設定、CI、依存関係だけのファイル */
const CONFIG =
  /^(?:\.github|\.circleci|\.changeset|\.husky|\.vscode)\/|(?:^|\/)(?:package\.json|tsconfig[^/]*\.json|\.[^/]+|[^/]+\.config\.[cm]?[jt]s|renovate\.json5?|go\.mod|Cargo\.toml|Gemfile|requirements[^/]*\.txt)$/u;
/** 版を上げるたびに書き足すもの。文章を直したわけではない */
const HISTORY = /(?:^|\/)(?:CHANGELOG|HISTORY|RELEASES?)[^/]*$/iu;
const TEXT = /\.(?:md|mdx|rst|adoc)$/iu;

/** by は、決め手になった手がかりの種類。detail は、その中身 */
export type Verdict = { purpose: string; by: (typeof CLUES)[number]; detail: string };
type Clued = Pick<Pull, 'title' | 'labels' | 'viewpoint' | 'files' | 'branch'>;

/** 言っていることが 1 つにそろっているときだけ決める */
function agreed(
  found: readonly (readonly [detail: string, purpose: string])[],
): Omit<Verdict, 'by'> | null {
  const [first] = found;
  if (first === undefined || found.some(([, purpose]) => purpose !== first[1])) return null;
  return { detail: first[0], purpose: first[1] };
}

export function byLabels(labels: readonly string[]): Omit<Verdict, 'by'> | null {
  return agreed(
    labels
      .filter((label) => !UNSURE.test(label.replaceAll(/[-_/]/gu, ' ')))
      .flatMap((label) =>
        label
          .toLowerCase()
          .split(/[^a-z]+/u)
          .flatMap((word) => {
            const purpose = WORDS.get(word);
            return purpose === undefined ? [] : [[label, purpose] as const];
          }),
      ),
  );
}

/** 変えたファイルが、全部ドキュメントか、全部テスト・設定・生成物のとき */
export function byFiles(
  files: Clued['files'],
  categories: readonly Category[],
): Omit<Verdict, 'by'> | null {
  const kinds = files.map(({ name }) => {
    const category = categoryOf(name, categories);
    if (category === GENERATED || category === TESTS || CONFIG.test(name) || HISTORY.test(name))
      return CARE;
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
  if (/^(?:dependabot|renovate|changeset-release)\//u.test(branch))
    return { detail: branch.split('/')[0] ?? '', purpose: CARE };
  // `alice/fix-login` のように、名前の後に来ることもある
  const [, head = '', next] = /^([a-z]+)(?:$|[-_/])(?:([a-z]+)(?:$|[-_/]))?/iu.exec(branch) ?? [];
  const words = [head, branch.startsWith(`${head}/`) ? (next ?? '') : ''];
  const [found] = words.flatMap((word) => {
    const purpose = WORDS.get(word.toLowerCase());
    return purpose === undefined ? [] : [{ detail: word, purpose }];
  });
  return found ?? null;
}

export function byWords(title: string): Omit<Verdict, 'by'> | null {
  // `[parser] Fix …` や `parser: fix …` の、場所の部分を外す
  const text = title.trim().replace(/^(?:\[[^\]]*\]|[\w@/.-]+:)\s*/u, '');
  const [found] = VERBS.flatMap(([pattern, purpose]) => {
    const detail = pattern.exec(text)?.[0];
    return detail === undefined ? [] : [{ detail, purpose }];
  });
  return found ?? null;
}

const markOf = (pr: Clued): Verdict | null => {
  const purpose = VIEWPOINTS[pr.viewpoint];
  return purpose === undefined ? null : { purpose, by: '題名の印', detail: pr.viewpoint };
};
const labelOf = (pr: Clued): Verdict | null => {
  const label = byLabels(pr.labels);
  return label === null ? null : { ...label, by: 'ラベル' };
};
/** 書いた人がはっきり示したもの。題名の印か、PR のラベル */
function told(pr: Clued, doubted: ReadonlySet<string>): Verdict | null {
  const mark = markOf(pr);
  if (mark !== null) return mark;
  const label = labelOf(pr);
  return label === null || doubted.has(keyOf(label)) ? null : label;
}

/** 書いた人が示していないときに見る、弱い手がかり。当てる順 */
function hints(pr: Clued, closing: readonly string[], categories: readonly Category[]): Verdict[] {
  const as = (by: Verdict['by'], found: Omit<Verdict, 'by'> | null): Verdict[] =>
    found === null ? [] : [{ ...found, by }];
  return [
    ...as('ブランチの名前', byBranch(pr.branch)),
    ...as('Issue や課題のラベル', byLabels(closing)),
    ...as('変えたファイル', byFiles(pr.files, categories)),
    ...as('題名の動詞', byWords(pr.title)),
  ];
}

/** 手がかりと、それが言う分け方の組 */
export type Doubt = { by: Verdict['by']; purpose: string; right: number; count: number };
const keyOf = ({ by, purpose }: Pick<Verdict, 'by' | 'purpose'>): string => `${by} ${purpose}`;
/** 比べるのに要る本数と、これより当たらなければ使わない割合 */
const ENOUGH = 10;
const TRUST = 0.8;

/**
 * このリポジトリでは当てにならない手がかり。題名の印かラベルのある PR で答え合わせをする。ラベルは、題名の印と比べる。
 * 同じ `fix-…` というブランチでも、直しだけに使う所と、何にでも使う所がある
 */
export function doubtsOf(
  list: readonly { pr: Clued; closing: readonly string[] }[],
  categories: readonly Category[] = defaultCategories,
): Doubt[] {
  // `feat: css` のように、機能の場所を指すラベルもある。先に、題名の印でラベルを確かめる
  const labels = wrong(
    list.map(({ pr }) => ({ answer: markOf(pr), hints: [labelOf(pr) ?? []].flat() })),
  );
  const doubted = new Set(labels.map(keyOf));
  return [
    ...labels,
    ...wrong(
      list.map(({ pr, closing }) => ({
        answer: told(pr, doubted),
        hints: hints(pr, closing, categories),
      })),
    ),
  ];
}

function wrong(list: readonly { answer: Verdict | null; hints: readonly Verdict[] }[]): Doubt[] {
  const seen = new Map<string, Doubt>();
  list.forEach(({ answer, hints: given }) => {
    if (answer === null) return;
    given.forEach(({ by, purpose }) => {
      const row = seen.get(keyOf({ by, purpose })) ?? { by, purpose, right: 0, count: 0 };
      row.count += 1;
      if (purpose === answer.purpose) row.right += 1;
      seen.set(keyOf({ by, purpose }), row);
    });
  });
  return [...seen.values()].filter(({ right, count }) => count >= ENOUGH && right / count < TRUST);
}

/**
 * 上から順に当てる。題名の印、PR のラベル、ブランチの名前、Issue や課題のラベル、変えたファイル、題名の動詞。
 * 設定やテストだけを変えた「Fix …」のように、ファイルと動詞が食い違えば決めない。
 * closing は、この PR が閉じる Issue と、id を書いた課題のラベル。doubts は doubtsOf の答えで、当てにしない手がかり
 */
export function judge(
  pr: Clued,
  closing: readonly string[],
  categories: readonly Category[] = defaultCategories,
  doubts: readonly Doubt[] = [],
): Verdict {
  const doubted = new Set(doubts.map(keyOf));
  const answer = told(pr, doubted);
  if (answer !== null) return answer;
  const [first, second] = hints(pr, closing, categories).filter(
    (hint) => !doubted.has(keyOf(hint)),
  );
  if (first === undefined) return { purpose: REST, by: '手がかりが無い', detail: '' };
  // 文章だけの変更は、「Fix typo」でもドキュメント
  if (
    first.by === '変えたファイル' &&
    second !== undefined &&
    first.purpose !== DOC &&
    second.purpose !== first.purpose
  )
    return {
      purpose: REST,
      by: '手がかりが食い違う',
      detail: `${first.detail} と ${second.detail}`,
    };
  return first;
}

/** 手がかりを表に並べる順。judge が当てる順と同じで、最後の 2 つは決められなかったもの */
export const CLUES = [
  '題名の印',
  'ラベル',
  'ブランチの名前',
  'Issue や課題のラベル',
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
    .find(
      ({ labels = [], title }) =>
        labels.some((label) => pr.labels.includes(label)) || title?.test(pr.title) === true,
    )?.name ?? REST;
