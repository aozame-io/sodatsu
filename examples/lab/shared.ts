/** 試作のプラグインが一緒に使うもの。 */
import { median, percent, type Pull, type Repo, type Run } from '../../src/index.ts';

export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;

export type Merged = Pull & { merged: number };
export const mergedOf = (pulls: readonly Pull[]): Merged[] =>
  pulls.filter((pr): pr is Merged => pr.merged !== null);
export const linesOf = (pr: Pull): number => pr.netAdditions + pr.netDeletions;
export const whole = (value: number | null): number | null => (value === null ? null : Math.round(value));
export const mid = (values: readonly number[]): number | null => whole(median(values));

/** 「73.1%（160 / 219）」。1 つも無ければ null */
export function ratio(values: readonly (boolean | null)[]): string | null {
  const known = values.filter((value) => value !== null);
  const hit = known.filter(Boolean).length;
  return known.length === 0 ? null : `${percent(hit, known.length)}%（${hit} / ${known.length}）`;
}

/** 番号ごとの、一発で通ったか。標準の指標と同じ数え方 */
export async function passes(repo: Repo): Promise<Map<number, boolean | null>> {
  const checks = await repo.checks();
  return new Map(
    [...checks].map(([number, { fails, brokeMain }]) => [
      number,
      fails === null ? null : fails === 0 && brokeMain !== true,
    ]),
  );
}

/** その PR が開いている間に、そのブランチで走った CI。古い順 */
export const runsOf = (pr: Pull, runs: readonly Run[]): Run[] =>
  runs.filter(
    (run) => run.branch === pr.branch && run.start >= pr.created - 60_000 && run.start <= (pr.closed ?? Infinity),
  );

export const dayOf = (at: number, tz: number): string =>
  new Date(at + tz * HOUR).toISOString().slice(0, 10).replaceAll('-', '/');
