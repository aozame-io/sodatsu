import { TruckIcon } from '@najimu/icons/preact';

import { changes } from '../findings.ts';
import { median, numbers, quantile, round1 } from '../math.ts';
import { definePlugin, type Panel } from '../plugin.ts';
import { HOUR, minutes } from '../time.ts';
import { deploysOf, type Troubles, outsideTrouble, troubleOf, judge } from './deploys.ts';
import { type Data, measure, levels } from './dora.ts';
import { mergedOf, perRepo, share, UNTOLD, wait } from './shared.ts';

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
  follows: 'term',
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
        hint: data.deploys.some(({ rework }) => rework === null)
          ? UNTOLD
          : `${fixesKnown ? '障害の直しが入ったデプロイ' : '直しの PR だけのデプロイで代わりにしている'}。全期間は ${share(data.deploys.map(({ rework }) => rework)).value ?? '—'}%`,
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
        label: 'マージまでの時間',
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
            'マージまでの時間',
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
        'リードタイム',
        '失敗率（%）',
        '復旧（分）',
        'やり直し（%）',
        'マージまでの時間（分）',
      ],
      all,
      (data) => {
        const m = measure(data, period.last);
        return [
          m.merged,
          m.deploys,
          [m.leadHours, m.leads, '時間'],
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
          label: 'マージまでの時間',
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
