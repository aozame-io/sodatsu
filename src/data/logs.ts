/**
 * 落ちたジョブのログから、訳の書いてありそうな行だけを拾う。
 * ログには、GitHub が伏せそこねた鍵や、人の名前、メールアドレスが混じることがある。
 * 拾った行を伏せてから返し、元のログは、控えにもどこにも残さない。
 */

export const HIDDEN = '［伏せた］';
/** 1 つのログから拾う行の数と、1 行の長さ */
const [MOST, LONG] = [12, 200];

/** 端末の色の印 */
// oxlint-disable-next-line no-control-regex -- 色の印は、制御文字で始まる
const COLORS = /\u001B\[[\d;?]*[A-Za-z]/gu;
const STAMP = /^\uFEFF?\d{4}-\d{2}-\d{2}T[\d:.]+Z ?/u;

/** 上から順に当てる。迷うものは、伏せるほうに倒す */
const SECRETS: readonly (readonly [RegExp, string])[] = [
  [/-----BEGIN [^-]*-----.*/gu, HIDDEN],
  // https://user:pass@host。鍵の中に @ や / があることもあるので、いちばん後ろの @ まで
  [/(\b[a-z][\w+.-]*:\/\/)(?:[^\s"'<>/@:]*:[^\s"'<>]*|[^\s/@]+)@/giu, `$1${HIDDEN}@`],
  // 場所そのものが鍵になっている、知らせの送り先
  [
    /(\bhttps?:\/\/(?:hooks\.slack\.com|(?:\w+\.)?discord(?:app)?\.com\/api\/webhooks|[\w.-]+\.webhook\.office\.com))\/[^\s"'<>]*/giu,
    `$1/${HIDDEN}`,
  ],
  // URL の ? から後ろ。署名やトークンが付くことがある
  [/(\bhttps?:\/\/[^\s?#"'<>]+)[?#][^\s"'<>]*/giu, `$1?${HIDDEN}`],
  [/\b(bearer|basic)(:?\s+)[\w.~+/=-]{6,}/giu, `$1$2${HIDDEN}`],
  [/\b((?:set-)?cookie|(?:proxy-)?authorization)(["']?\s*[:=]\s*).*/giu, `$1$2${HIDDEN}`],
  // 空白の入った鍵もあるので、パスワードは行の終わりまで。\" は、JSON の中の JSON
  [
    /([\w-]*(?:passw(?:or)?d|passphrase|(?<=[_-])pass|pwd)\b)(\\?["']?\s*[:=]\s*)\S.*/giu,
    `$1$2${HIDDEN}`,
  ],
  [
    /([\w-]*(?:token|secret|passw(?:or)?d|passphrase|api[_-]?key|access[_-]?key|private[_-]?key|account[_-]?key|credential|session|signature)[\w-]*)(\\?["']?\s*[:=]\s*)(?:\\"[^"]*"|"[^"]*"|'[^']*'|\S+)/giu,
    `$1$2${HIDDEN}`,
  ],
  // invalid token "……"
  [/\b(token|secret|password|passphrase|api key)(\s+)(?:"[^"]*"|'[^']*')/giu, `$1$2${HIDDEN}`],
  [/(--?(?:token|password|secret|api-key)\s+)\S+/giu, `$1${HIDDEN}`],
  // curl -u user:pass
  [/((?:^|\s)(?:-u|--user)[\s=]+)[^\s:]+:\S+/gu, `$1${HIDDEN}`],
  [
    /\b(?:gh[a-z]_|github_pat_|glpat-|npm_|sk-|sk_|pk_|rk_|xox[a-z]-|AKIA|ASIA|AIza|dckr_pat_|hf_|do[a-z]_v1_|ya29\.|SG\.)[\w.-]{6,}/gu,
    HIDDEN,
  ],
  [/\beyJ[\w-]+\.[\w-]+(?:\.[\w-]*)?/gu, HIDDEN],
  // 名前 <メールアドレス>。git が、書いた人をこの形で出す
  [/\b(author|committer|co-authored-by|signed-off-by)(\s*:\s*).*/giu, `$1$2${HIDDEN}`],
  [/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/gu, HIDDEN],
  [/((?:\/home|\/Users|\\Users)[/\\])(?!runner\b)[^/\\\s:"']+/gu, `$1${HIDDEN}`],
  [/\b(?:\d{1,3}\.){3}\d{1,3}\b/gu, HIDDEN],
  [/\b(?:[\da-f]{1,4}:){4,7}[\da-f]{1,4}\b/giu, HIDDEN],
  // 0 を略した形。Rust の a::b と間違えないように、数字の入った組が要る
  [
    /(?<![\w:])(?=[\da-f:]*\d)[\da-f]{1,4}(?::[\da-f]{1,4})*::(?:[\da-f]{1,4}(?::[\da-f]{1,4})*)?(?![\w:])/giu,
    HIDDEN,
  ],
  // 長くて、数字と文字の混ざったもの。コミットの sha も入る
  [/(?<![\w+/=-])(?=[\w+/=-]*\d)(?=[\w+/=-]*[A-Za-z])[\w+=-]{24,}(?![\w+=-])/gu, HIDDEN],
  [/(?<![\w+/=.-])(?=[\w+/=]*\d)[\w+/=]{40,}/gu, HIDDEN],
];
export const mask = (line: string): string =>
  SECRETS.reduce((text, [pattern, to]) => text.replace(pattern, to), line);

/** 落ちたテストの名前など、いちばん手がかりになる行 */
const FIRST =
  /^\s*(?:\(fail\)|FAIL\b|✗|✘|×|✖|not ok\b|--- FAIL)|\berror TS\d+|\berror\[E\d+\]|\bnpm (?:ERR!|error) code\b/u;
const SECOND =
  /\b\w*(?:Error|Exception)\b\s*[:(]|\berror\s*[:-]|\bfatal:|\bpanic(?:ked)?\b|exceeded the maximum|\btimed? ?out\b|No space left|out of memory|Killed|\bERR(?:OR|!)|^\s*stderr: ./iu;
/** ENOENT や ECONNRESET。小文字も当てると、exitCode のような名前まで拾う */
const CODE = /\bE[A-Z]{4,}\b/u;
/** どの失敗にも付くだけで、訳の分からない行 */
const EMPTY =
  /Process completed with exit code|exited with (?:code|exit code)|^\s*0 (?:fail|error)|^\s*(?:\(pass\)|✓|✔|PASS\b|ok \d)|^\s*\d+ \| |^\[command\]|^(?:\[[\w:.-]+\] )?\$ |\bWARN(?:ING)?\b|ERROR task failed|^\s*error:\s*$/u;

/** 落ちた手順の行だけ。後片付けの行は、落ちた後に出る */
function stepIn(lines: readonly string[]): string[] {
  const end = lines.findIndex((line) => line.startsWith('##[error]Process completed'));
  const until = end === -1 ? lines.length : end;
  const from = lines.slice(0, until).findLastIndex((line) => line.startsWith('##[group]Run '));
  // 手順の頭の、動かすコマンドと環境変数の並びは飛ばす。鍵の名前や値が並ぶ
  const body = lines.indexOf('##[endgroup]', from);
  return lines.slice(from !== -1 && body !== -1 && body < until ? body + 1 : 0, until);
}

/** 訳の書いてありそうな行。伏せてある。1 つも無ければ、落ちる前の最後の行 */
export function gistOf(log: string): string[] {
  const lines = stepIn(
    log.split(/\r?\n/u).map((line) => line.replace(STAMP, '').replaceAll(COLORS, '').trimEnd()),
  )
    .map((line) => line.replace(/^##\[error\]/u, 'error: '))
    .filter((line) => line.trim() !== '' && !line.startsWith('##[') && !EMPTY.test(line));
  const [first, second] = [
    lines.filter((line) => FIRST.test(line)),
    lines.filter((line) => !FIRST.test(line) && (SECOND.test(line) || CODE.test(line))),
  ];
  const found = [...first, ...second];
  const chosen = [
    ...new Set((found.length > 0 ? found : lines.slice(-3)).map((line) => line.trim())),
  ];
  // 伏せてから切る。先に切ると、鍵の形が崩れて残ることがある
  return chosen.slice(0, MOST).map((line) => mask(line.slice(0, LONG * 20)).slice(0, LONG));
}
