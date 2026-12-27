/** 数え方の決まり。説明は README の「数え方」。 */

export type Kind = '機能' | '直し' | 'その他';
export type Weight = '小' | '中' | '大';

/** ファイルの分け方。counted が false の種類は、PR の重さに数えない */
export type Category = { name: string; counted: boolean; patterns: readonly RegExp[] };

export const PRODUCT = '製品コード';
export const TESTS = 'テスト・計測';
const DOCS = 'ドキュメント';
export const GENERATED = '生成物・取り込み';
const OTHER = 'その他';

/** 上から順に当てて、最初に当たった種類にする。どれにも当たらなければ「その他」 */
export const defaultCategories: readonly Category[] = [
  {
    name: GENERATED,
    counted: false,
    patterns: [
      /(?:^|\/)[^/]+\.(?:lock|lockb|snap)$/u,
      /(?:^|\/)(?:package-lock\.json|pnpm-lock\.yaml|go\.sum)$/u,
      /\.min\.js$/u,
      /(?:^|\/)(?:vendor|__snapshots__|dist|node_modules)\//u,
    ],
  },
  { name: DOCS, counted: true, patterns: [/^(?:docs|site|website)\//u, /^[^/]+\.mdx?$/u] },
  {
    name: TESTS,
    counted: true,
    patterns: [
      /^(?:tests?|e2e|bench|benchmarks?|spec)\//u,
      /(?:^|\/)__tests__\//u,
      /\.(?:test|spec)\.[a-z]+$/u,
      /_test\.go$/u,
    ],
  },
  { name: PRODUCT, counted: true, patterns: [/^(?:src|lib|packages|app|bin|cmd|internal|pkg)\//u] },
];

export function categoryOf(path: string, categories: readonly Category[]): string {
  return categories.find((c) => c.patterns.some((p) => p.test(path)))?.name ?? OTHER;
}

/** 表に並べる順。製品コード・テスト・ドキュメント、足した種類、その他、生成物 */
export function categoryNames(categories: readonly Category[]): string[] {
  const names = categories.map(({ name }) => name);
  const first = [PRODUCT, TESTS, DOCS].filter((name) => names.includes(name));
  const rest = names.filter((name) => name !== GENERATED);
  return [...new Set([...first, ...rest, OTHER, ...names])];
}

/** PR の重さに数える種類か */
export const isCounted = (name: string, categories: readonly Category[]): boolean =>
  categories.find((c) => c.name === name)?.counted ?? true;

/** 大は行かファイルのどちらかが越えたとき、小は両方が下のとき */
export function weightOf(files: number, lines: number): Weight {
  if (lines >= 1000 || files >= 30) return '大';
  return lines < 200 && files <= 5 ? '小' : '中';
}

/** 題名の先頭の絵文字（gitmoji）か、Conventional Commits の接頭辞（feat: や fix(ui): ） */
const VIEWPOINTS: readonly (readonly [emoji: string, prefix: string, name: string])[] = [
  ['✨', 'feat', '機能'],
  ['🐛', 'fix', '不具合の直し'],
  ['📝📚', 'docs', 'ドキュメント'],
  ['💄', 'style', '見た目・UI'],
  ['⚡', 'perf', '速さ'],
  ['✅', 'test', 'テスト'],
  ['🔧👷', 'ci|build|chore', '設定・CI'],
  ['♻🚚🔥', 'refactor', '整理'],
  ['🔖🚀', 'release', 'リリース'],
  ['🔒', 'security', 'セキュリティ'],
  ['♿', 'a11y', 'アクセシビリティ'],
  ['🌐', 'i18n', '多言語'],
  ['📊', 'metrics', '計測'],
  ['📦⬆', 'deps', '依存関係'],
];
const VIEWPOINT_TESTS = VIEWPOINTS.map(
  ([emoji, prefix, name]) =>
    [new RegExp(String.raw`^(?:[${emoji}]|(?:${prefix})(?:\([^)]*\))?!?:)`, 'iu'), name] as const,
);

export function viewpointOf(title: string): string {
  const head = title.trim();
  return VIEWPOINT_TESTS.find(([pattern]) => pattern.test(head))?.[1] ?? OTHER;
}

/** 何のための PR か。labels のどれかが付いているか、title が題名に当たるもの */
export type Investment = {
  name: string;
  labels?: readonly string[];
  title?: RegExp;
  /** 機能の PR、直しの PR に数えるか。省くと、題名の印とラベルで決める */
  kind?: Kind;
};
/** 色で見分けられるのは、「その他」を入れて 8 つまで */
export const MOST = 7;
/** 設定の分け方。上から順に当てる */
export const investmentOf = (
  pr: { title: string; labels: readonly string[] },
  own: readonly Investment[],
): Investment | undefined =>
  own
    .slice(0, MOST)
    .find(
      ({ labels = [], title }) =>
        labels.some((label) => pr.labels.includes(label)) || title?.test(pr.title) === true,
    );

/** 題名で決まらなければラベルを見る。どちらにも手がかりが無ければ null */
export function kindOf(title: string, labels: readonly string[]): Kind | null {
  const viewpoint = viewpointOf(title);
  if (viewpoint === '機能') return '機能';
  if (viewpoint === '不具合の直し') return '直し';
  if (viewpoint !== OTHER) return 'その他';
  if (labels.some((label) => /bug|fix/iu.test(label))) return '直し';
  return labels.some((label) => /feature|enhancement/iu.test(label)) ? '機能' : null;
}

/** 設定で決めた種類が先。題名に印が無ければ、観点もそれにそろえる */
export function sortOf(
  pr: { title: string; labels: readonly string[] },
  own: readonly Investment[],
): { kind: Kind | null; viewpoint: string } {
  const viewpoint = viewpointOf(pr.title);
  const told = investmentOf(pr, own)?.kind;
  if (told === undefined) return { kind: kindOf(pr.title, pr.labels), viewpoint };
  if (viewpoint !== OTHER || told === 'その他') return { kind: told, viewpoint };
  return { kind: told, viewpoint: told === '直し' ? '不具合の直し' : told };
}

/** PR 本文の「変更内容 / Changes / What」の節にある、いちばん外側の箇条書きの数。無ければ 1 */
export function itemsOf(body: string): number {
  const lines = body.split(/\r?\n/u);
  const start = lines.findIndex((line) => /^#{1,6} .*(?:変更内容|Changes|What)/iu.test(line));
  if (start === -1) return 1;
  const level = /^#+/u.exec(lines[start] ?? '')?.[0].length ?? 1;
  const after = lines.slice(start + 1);
  // 同じ深さか、もっと上の見出しで節が終わる
  const end = after.findIndex((line) => (/^#+(?= )/u.exec(line)?.[0].length ?? Infinity) <= level);
  const section = end === -1 ? after : after.slice(0, end);
  return Math.max(1, section.filter((line) => /^[-*] /u.test(line)).length);
}

const AI = /claude|copilot|cursor|codex|devin|gemini|aider|chatgpt|openhands|jules/iu;
/** コミットの Co-authored-by にある AI の名前 */
export function aiNames(message: string): string[] {
  return [...message.matchAll(/^co-authored-by:\s*([^<\n]*)/gimu)]
    .map((match) => (match[1] ?? '').trim())
    .filter((name) => AI.test(name));
}

export const NO_MODEL = '記載なし';
/** 「Claude」だけの名前は、モデルが分からない */
export function modelOf(message: string): string {
  const names = aiNames(message);
  const named = [...new Set(names.filter((name) => /\s/u.test(name)))].toSorted();
  if (named.length > 0) return named.join(' + ');
  return names[0] === undefined ? NO_MODEL : `${names[0]}（モデル名なし）`;
}
