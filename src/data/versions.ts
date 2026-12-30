/** 版を比べる。SemVer と、Python の数字だけの版を読む。 */
type Version = { numbers: number[]; pre: string };

export function parseVersion(text: string): Version | null {
  const found = /^v?(\d+(?:\.\d+)*)(?:[-.]?([A-Za-z][\w.-]*)|-([\d][\w.-]*))?(?:\+.*)?$/u.exec(
    text.trim(),
  );
  if (found === null) return null;
  const pre = found[2] ?? found[3] ?? '';
  // Python の post は、試しの版ではなく、出した後の直し
  return { numbers: (found[1] ?? '').split('.').map(Number), pre: /^post/iu.test(pre) ? '' : pre };
}
export const isPre = (text: string): boolean => parseVersion(text)?.pre !== '';

function comparePre(a: string, b: string): number {
  if (a === b) return 0;
  // 印の無いほうが、後に出たもの
  if (a === '' || b === '') return a === '' ? 1 : -1;
  return a.localeCompare(b, 'en', { numeric: true });
}
/** a が新しければ正。読めない版は、いちばん古いとみなす */
export function compareVersions(a: string, b: string): number {
  const [x, y] = [parseVersion(a), parseVersion(b)];
  if (x === null || y === null) return Number(x !== null) - Number(y !== null);
  const length = Math.max(x.numbers.length, y.numbers.length);
  const gap = Array.from({ length }, (_, i) => (x.numbers[i] ?? 0) - (y.numbers[i] ?? 0)).find(
    (one) => one !== 0,
  );
  return gap ?? comparePre(x.pre, y.pre);
}

/** 大きい版の差は、使い方が変わることがある。0.x では 2 つ目の数字がそれに当たる */
export type Gap = '大きい版' | '小さい版';
export function gapOf(now: string, latest: string): Gap | null {
  if (parseVersion(now) === null || compareVersions(latest, now) <= 0) return null;
  const line = (text: string): string => {
    const [major = 0, minor = 0] = parseVersion(text)?.numbers ?? [];
    return major === 0 ? `0.${minor}` : String(major);
  };
  return line(now) === line(latest) ? '小さい版' : '大きい版';
}
