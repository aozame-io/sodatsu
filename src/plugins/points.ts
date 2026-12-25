/** ラベルに書いた見積もりの点を読む。 */

const POINTS = /^(?:sp|points?|story[ -]?points?|estimate)[\s:/=-]*(\d+(?:\.\d+)?)$/iu;
/** ラベルに書いた見積もり。無ければ null */
export function pointsOf(labels: readonly string[], pattern: RegExp = POINTS): number | null {
  const found = labels.map((label) => Number(pattern.exec(label)?.[1] ?? Number.NaN));
  return found.find((value) => Number.isFinite(value)) ?? null;
}
