import { TruckIcon } from '@soroe/icons/preact';

import { changes, ENOUGH } from '../findings.ts';
import type { Pull } from '../github/pulls.ts';
import type { Repo, Run } from '../github/repo.ts';
import { median, numbers, percent, quantile, round1 } from '../math.ts';
import { inside, type Period, type Span } from '../period.ts';
import { definePlugin, type Panel } from '../plugin.ts';
import { HOUR, minutes } from '../time.ts';
import { closesOf } from './issues.ts';
import { mergedOf, perRepo, wait } from './shared.ts';

type Row = {
  merged: number;
  /** どれも分 */
  coding: number | null;
  wait: number;
  release: number | null;
  /** 最初のコミットから、マージの後で最初に出たリリースまで */
  lead: number | null;
};
/** デプロイ。failed は、出せたが、その後に障害があったか */
type Deploy = { at: number; failed: boolean; rework: boolean };
type Data = {
  rows: Row[];
  /** 出せたもの。古い順 */
  deploys: Deploy[];
  /** 出そうとした回と、出せたか。リリースには失敗の記録が無いので null */
  tries: { at: number; ok: boolean }[] | null;
  /** 直るまでの時間。続いていれば null */
  recoveries: { from: number; minutes: number | null }[];
  mainRuns: Run[];
  /** 障害のラベルかファイルが決めてあるか。無ければ、失敗率と復旧は CI で代わりにする */
  incidents: boolean;
  /** 障害を直した PR が分かるか。無ければ、直しの PR だけのデプロイで代わりにする */
  fixesKnown: boolean;
  source: string;
  days: number;
};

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
async function deploysOf({
  options,
  data,
  releases,
}: Repo): Promise<Pick<Data, 'tries' | 'source'> & { times: number[] }> {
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
type Troubles = { list: Trouble[]; fixes: ReadonlySet<Pull> | null };

/** 設定に書いたファイルの障害 */
async function outsideTrouble(repo: Repo, merged: readonly Pull[]): Promise<Troubles> {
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
async function troubleOf(repo: Repo, merged: readonly Pull[], label: string): Promise<Troubles> {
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
  return times.map((at, i) => {
    const mine = merged.filter((pr) => pr.merged <= at && pr.merged > (times[i - 1] ?? 0));
    const fixes = trouble?.fixes ?? null;
    const rework =
      fixes === null
        ? mine.length > 0 && mine.every(({ kind }) => kind === '直し')
        : mine.some((pr) => fixes.has(pr));
    return { at, failed: blamed.has(at), rework };
  });
}

const decided = (runs: readonly Run[]): Run[] =>
  runs.filter((run) => run.conclusion === 'success' || run.conclusion === 'failure');

function measure(all: readonly Data[], span: Span) {
  const rows = all.flatMap((d) => d.rows).filter((row) => inside(row.merged, span));
  const leads = numbers(rows.map((row) => row.lead));
  const red = numbers(
    all.flatMap((d) => d.recoveries).flatMap((r) => (inside(r.from, span) ? [r.minutes] : [])),
  );
  const deploys = all.flatMap((d) => d.deploys).filter(({ at }) => inside(at, span));
  const tries = all.flatMap((d) => d.tries ?? []).filter(({ at }) => inside(at, span));
  // 障害で数えるリポジトリと、CI で代わりにするリポジトリが混ざることがある
  const judged = [
    ...all
      .filter((d) => d.incidents)
      .flatMap((d) => d.deploys)
      .filter(({ at }) => inside(at, span))
      .map(({ failed }) => failed),
    ...decided(all.filter((d) => !d.incidents).flatMap((d) => d.mainRuns))
      .filter((run) => inside(run.start, span))
      .map((run) => run.conclusion === 'failure'),
  ];
  const lead = median(leads);
  return {
    merged: rows.length,
    deploys: deploys.length,
    reworkPct: percent(deploys.filter(({ rework }) => rework).length, deploys.length),
    brokenPct: percent(tries.filter(({ ok }) => !ok).length, tries.length),
    tries: tries.length,
    leadHours: lead === null ? null : round1(lead / 60),
    leads: leads.length,
    failPct: percent(judged.filter(Boolean).length, judged.length),
    runs: judged.length,
    recoverMin: round1(median(red)),
    reds: red.length,
    waitMin: round1(median(rows.map((row) => row.wait))),
  };
}

/** DORA の 2024 年の群の境目。越えなかった最初の段の名前。数回分の数字では、群を言わない */
function level(
  value: number | null,
  count: number,
  steps: readonly (readonly [number, string])[],
): string {
  if (value === null || count < ENOUGH) return '';
  const name = steps.find(([limit]) => value <= limit)?.[1] ?? '低相当';
  return `。全期間の数字は、DORA の群の目安で${name}`;
}

/** 期間いっぱいの数字。DORA の群の目安に使う */
function levels(data: Data, { now }: Period) {
  const all = measure([data], [0, now]);
  const { deploys, days } = data;
  return {
    deploys: level(days === 0 ? null : days / deploys.length, deploys.length, [
      [1, 'エリート相当'],
      [7, '高相当'],
      [30, '中相当'],
    ]),
    lead: level(all.leadHours, all.leads, [
      [24, 'エリート相当'],
      [168, '高相当'],
      [720, '中相当'],
    ]),
    fail: level(all.failPct, all.runs, [
      [5, 'エリート相当'],
      [20, '中〜高相当'],
    ]),
    recover: level(all.recoverMin, all.reds, [
      [60, 'エリート相当'],
      [1440, '中〜高相当'],
      [10_080, '中相当'],
    ]),
  };
}

const stage = (name: string, values: number[]): (string | number | null)[] => [
  name,
  round1(median(values)),
  round1(quantile(values, 0.75)),
  values.length,
];

export const delivery = definePlugin<Data>({
  name: 'delivery',
  title: 'デリバリーの 5 指標（DORA）',
  icon: TruckIcon,
  group: 'リリース',
  lead: '直近と、その前の同じ長さの期間を比べる。',
  async collect({ repo }) {
    const pulls = await repo.pulls();
    const merged = mergedOf(pulls);
    const { times, tries, source } = await deploysOf(repo);
    const { incident, files } = repo.options;
    let trouble: Troubles | null = null;
    if (files?.incidents !== undefined) trouble = await outsideTrouble(repo, merged);
    else if (incident !== undefined) trouble = await troubleOf(repo, merged, incident);
    const first = Math.min(...pulls.map((pr) => pr.created));
    const last = Math.max(first, ...merged.map((pr) => pr.merged));
    return {
      rows: merged.map((pr) => {
        const release = times.find((at) => at >= pr.merged) ?? null;
        const { firstCommit } = pr;
        return {
          merged: pr.merged,
          coding: firstCommit === null ? null : minutes(firstCommit, pr.created),
          wait: wait(pr),
          release: release === null ? null : minutes(pr.merged, release),
          lead: release === null || firstCommit === null ? null : minutes(firstCommit, release),
        };
      }),
      deploys: judge(times, merged, trouble),
      tries,
      source,
      incidents: trouble !== null,
      fixesKnown: (trouble?.fixes ?? null) !== null,
      recoveries:
        trouble === null
          ? await repo.red()
          : trouble.list.map(({ at, end }) => ({
              from: at,
              minutes: end === null ? null : minutes(at, end),
            })),
      mainRuns: trouble === null ? await repo.mainRuns() : [],
      days: pulls.length === 0 ? 0 : Math.max(last - first, HOUR) / (24 * HOUR),
    };
  },
  panels(data, { repo, period }) {
    const [last, prev] = [measure([data], period.last), measure([data], period.prev)];
    const lv = levels(data, period);
    const { incidents, fixesKnown, source } = data;
    const panels: Panel[] = [
      {
        type: 'stat',
        label: 'デプロイの頻度',
        value: last.deploys,
        unit: '回',
        hint: `${source}${lv.deploys}`,
        compare: { prev: prev.deploys, better: 'up' },
      },
      {
        type: 'stat',
        label: '変更のリードタイム',
        value: last.leadHours,
        unit: '時間',
        hint: `最初のコミットから、次のデプロイまで（中央値）${lv.lead}`,
        compare: { prev: prev.leadHours, better: 'down' },
      },
      {
        type: 'stat',
        label: '変更の失敗率',
        value: last.failPct,
        unit: '%',
        hint: `${incidents ? '出した後に障害があったデプロイの割合' : `${repo.branch} の CI が落ちた割合で代わりにしている`}${lv.fail}`,
        compare: { prev: prev.failPct, better: 'down' },
      },
      {
        type: 'stat',
        label: '復旧までの時間',
        value: last.recoverMin,
        unit: '分',
        hint: `${incidents ? '障害が始まってから、直るまで' : `${repo.branch} が赤くなってから、緑に戻るまで`}（中央値）${lv.recover}`,
        compare: { prev: prev.recoverMin, better: 'down' },
      },
      {
        type: 'stat',
        label: 'やり直しのデプロイ',
        value: last.reworkPct,
        unit: '%',
        hint: `${fixesKnown ? '障害の直しが入ったデプロイ' : '直しの PR だけのデプロイで代わりにしている'}。全期間は ${percent(data.deploys.filter(({ rework }) => rework).length, data.deploys.length) ?? '—'}%`,
        compare: { prev: prev.reworkPct, better: 'down' },
      },
      ...(data.tries === null
        ? []
        : [
            {
              type: 'stat' as const,
              label: '出せなかったデプロイ',
              value: last.brokenPct,
              unit: '%',
              hint: `出そうとした ${last.tries} 回のうち、途中で落ちたもの`,
              compare: { prev: prev.brokenPct, better: 'down' as const },
            },
          ]),
      {
        type: 'stat',
        label: 'マージ待ち',
        value: last.waitMin,
        unit: '分',
        hint: 'PR を開いてからマージまで（中央値）',
        compare: { prev: prev.waitMin, better: 'down' },
      },
      {
        type: 'table',
        title: '段階ごとの時間（全期間）',
        head: ['段階', '中央値（分）', '75%点（分）', 'PR'],
        rows: [
          stage('コミットからPRまで', numbers(data.rows.map((row) => row.coding))),
          stage(
            'マージ待ち',
            data.rows.map((row) => row.wait),
          ),
          stage('公開待ち', numbers(data.rows.map((row) => row.release))),
        ],
      },
    ];
    return panels;
  },
  overview: (all, { period }) => [
    perRepo(
      `直近${period.label}`,
      [
        'マージ',
        'デプロイ',
        'リードタイム（時間）',
        '失敗率（%）',
        '復旧（分）',
        'やり直し（%）',
        'マージ待ち（分）',
      ],
      all,
      (data) => {
        const m = measure(data, period.last);
        return [
          m.merged,
          m.deploys,
          [m.leadHours, m.leads],
          [m.failPct, m.runs],
          [m.recoverMin, m.reds],
          [m.reworkPct, m.deploys],
          [m.waitMin, m.merged],
        ];
      },
    ),
  ],
  findings(data, { repo, period }) {
    const [last, prev] = [measure([data], period.last), measure([data], period.prev)];
    return changes(
      [
        {
          label: '変更のリードタイム',
          kind: 'amount',
          unit: '時間',
          better: 'down',
          least: 1,
          last: { value: last.leadHours, count: last.leads },
          prev: { value: prev.leadHours, count: prev.leads },
        },
        {
          label: data.incidents ? '変更の失敗率' : `${repo.branch} の CI が落ちた割合`,
          kind: 'percent',
          unit: '%',
          better: 'down',
          counter: '回',
          last: { value: last.failPct, count: last.runs },
          prev: { value: prev.failPct, count: prev.runs },
        },
        {
          label: 'マージ待ち',
          kind: 'amount',
          unit: '分',
          better: 'down',
          least: 10,
          last: { value: last.waitMin, count: last.merged },
          prev: { value: prev.waitMin, count: prev.merged },
        },
      ],
      period.label,
    );
  },
});
