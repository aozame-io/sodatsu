/** デプロイと、その後の障害を集める。 */
import type { Pull } from '../github/pulls.ts';
import type { Repo } from '../github/repo.ts';
import { closesOf } from './issues.ts';
import { tellsKind } from './shared.ts';

/** デプロイ。failed は、出せたが、その後に障害があったか。rework は、直しの PR を見分けられなければ null */
export type Deploy = { at: number; failed: boolean; rework: boolean | null };

type Try = { at: number; ok: boolean };

const triesIn = async (data: Repo['data'], environment: string): Promise<Try[]> => {
  const all = await data.deployments();
  return all.flatMap((one) =>
    one.environment === environment && one.result !== null && one.finishedAt !== null
      ? [{ at: one.finishedAt, ok: one.result === 'success' }]
      : [],
  );
};
const triesOf = async (data: Repo['data'], workflow: string): Promise<Try[]> => {
  const all = await data.runs(workflow);
  return all.flatMap(({ conclusion, startedAt, endedAt }) =>
    ['success', 'failure', 'timed_out', 'startup_failure'].includes(conclusion ?? '')
      ? [{ at: endedAt ?? startedAt, ok: conclusion === 'success' }]
      : [],
  );
};

/** 出せた時刻と、失敗も入れた回 */
export async function deploysOf({
  options,
  data,
  releases,
}: Repo): Promise<{ source: string; tries: Try[] | null; times: number[] }> {
  const from = options.deploys ?? 'releases';
  if (from === 'releases')
    return { source: 'リリースを出した回数', tries: null, times: await releases() };
  const tries =
    'environment' in from
      ? await triesIn(data, from.environment)
      : await triesOf(data, from.workflow);
  const times = tries.filter(({ ok }) => ok).map(({ at }) => at);
  const source =
    'environment' in from
      ? `環境「${from.environment}」に出した回数`
      : `${from.workflow} が通った回数`;
  return { source, tries, times: times.toSorted((a, b) => a - b) };
}

type Trouble = { at: number; end: number | null };
/** fixes は、障害を直した PR。どれで直したかが分からなければ null */
export type Troubles = { list: Trouble[]; fixes: ReadonlySet<Pull> | null };

/** 設定に書いたファイルの障害 */
export async function outsideTrouble(repo: Repo, merged: readonly Pull[]): Promise<Troubles> {
  const all = await repo.data.incidents();
  const fixed = new Set(all.flatMap(({ fixedBy }) => fixedBy ?? []));
  return {
    list: all.map(({ startedAt, resolvedAt }) => ({ at: startedAt, end: resolvedAt })),
    fixes: all.some(({ fixedBy }) => fixedBy !== null)
      ? new Set(merged.filter(({ number }) => fixed.has(number)))
      : null,
  };
}

/** 障害の始まりと終わり、障害を直した PR */
export async function troubleOf(
  repo: Repo,
  merged: readonly Pull[],
  label: string,
): Promise<Troubles> {
  const all = repo.data.repo.issues ? await repo.data.issues() : [];
  const issues = all.filter(({ labels }) => labels.includes(label));
  const own = new Set(issues.map(({ number }) => number));
  const closing = (pr: Pull): boolean =>
    closesOf(pr.body, repo.name).some((number) => own.has(number));
  const list: Trouble[] = [
    ...issues.map(({ createdAt, closedAt }) => ({ at: createdAt, end: closedAt })),
    // Issue を閉じる PR は、同じ障害。2 回数えない
    ...merged
      .filter((pr) => pr.labels.includes(label) && !closing(pr))
      .map((pr) => ({ at: pr.created, end: pr.merged })),
  ];
  return { list, fixes: new Set(merged.filter((pr) => pr.labels.includes(label) || closing(pr))) };
}

/** 障害は、その前に最後に出たデプロイのせいとみなす */
export function judge(
  times: readonly number[],
  merged: readonly (Pick<Pull, 'kind'> & { merged: number })[],
  trouble: { list: readonly Trouble[]; fixes: ReadonlySet<unknown> | null } | null,
): Deploy[] {
  const blamed = new Set(
    (trouble?.list ?? []).map(({ at }) => times.findLast((time) => time <= at)),
  );
  const told = tellsKind(merged);
  return times.map((at, i) => {
    const mine = merged.filter((pr) => pr.merged <= at && pr.merged > (times[i - 1] ?? 0));
    const fixes = trouble?.fixes ?? null;
    const failed = blamed.has(at);
    if (fixes !== null) return { at, failed, rework: mine.some((pr) => fixes.has(pr)) };
    const onlyFixes = mine.length > 0 && mine.every(({ kind }) => kind === '直し');
    return { at, failed, rework: told ? onlyFixes : null };
  });
}
