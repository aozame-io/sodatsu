/** ファイルの名前から、言語の名前を決める。中身は見ない。 */
const BY_END: Readonly<Record<string, string>> = {
  TypeScript: 'ts tsx mts cts',
  JavaScript: 'js jsx mjs cjs',
  Python: 'py pyi',
  Rust: 'rs',
  Go: 'go',
  Java: 'java',
  Kotlin: 'kt kts',
  Swift: 'swift',
  'Objective-C': 'm mm',
  C: 'c h',
  'C++': 'cc cpp cxx hh hpp hxx',
  'C#': 'cs',
  'F#': 'fs fsx',
  Ruby: 'rb rake gemspec',
  PHP: 'php',
  Scala: 'scala sbt',
  Dart: 'dart',
  Elixir: 'ex exs',
  Erlang: 'erl hrl',
  Haskell: 'hs',
  OCaml: 'ml mli',
  Clojure: 'clj cljs cljc edn',
  Lua: 'lua',
  Perl: 'pl pm',
  R: 'r',
  Julia: 'jl',
  Zig: 'zig',
  Nix: 'nix',
  シェル: 'sh bash zsh fish',
  PowerShell: 'ps1 psm1',
  Vue: 'vue',
  Svelte: 'svelte',
  Astro: 'astro',
  HTML: 'html htm',
  CSS: 'css scss sass less',
  SQL: 'sql',
  GraphQL: 'graphql gql',
  'Protocol Buffers': 'proto',
  Terraform: 'tf tfvars hcl',
  Markdown: 'md mdx markdown',
  文章: 'txt rst adoc',
  JSON: 'json jsonc json5 jsonl',
  YAML: 'yml yaml',
  TOML: 'toml',
  XML: 'xml xsd xsl plist',
  画像: 'png jpg jpeg gif webp avif svg ico bmp icns',
  '動画・音': 'mp4 webm mov mp3 wav ogg flac m4a',
  フォント: 'woff woff2 ttf otf eot',
};
const LANGUAGES = new Map(
  Object.entries(BY_END).flatMap(([name, ends]) => ends.split(' ').map((end) => [end, name])),
);
const OTHER = 'その他';

export function languageOf(path: string): string {
  const name = path.slice(path.lastIndexOf('/') + 1);
  if (/^(?:Dockerfile|Containerfile)(?:\.|$)/u.test(name)) return 'Dockerfile';
  if (/^(?:GNU)?[Mm]akefile$/u.test(name)) return 'Makefile';
  const end = /[^.]\.([^.]+)$/u.exec(name)?.[1]?.toLowerCase();
  return LANGUAGES.get(end ?? '') ?? OTHER;
}
