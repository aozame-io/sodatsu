import { UsersIcon } from '@najimu/icons/preact';

import type { MergedAs } from '../github/pulls.ts';
import { median, percent, round1, sum } from '../math.ts';
import { definePlugin } from '../plugin.ts';
import { modelOf, NO_MODEL } from '../rules.ts';
import { mergedOf, perRepo, wait } from './shared.ts';

/** waits は、開いてからマージまでの分 */
type Data = { waits: Record<MergedAs, number[]>; labelled: boolean; models: string[] };

const named = (models: readonly string[]): number | null =>
  percent(models.filter((model) => model !== NO_MODEL).length, models.length);
const count = (data: readonly Data[], as: MergedAs): number =>
  sum(data.map(({ waits }) => waits[as].length));
const middle = (values: readonly number[]): string =>
  `開いてからマージまで ${round1(median(values))?.toLocaleString('ja-JP') ?? '—'} 分（中央値）`;

export const people = definePlugin<Data>({
  name: 'people',
  title: '人と AI',
  icon: UsersIcon,
  group: '人と AI',
  async collect({ repo }) {
    const merged = mergedOf(await repo.pulls());
    const commits = await repo.commits();
    const waits = (as: MergedAs): number[] => merged.filter((pr) => pr.mergedAs === as).map(wait);
    return {
      waits: {
        person: waits('person'),
        agent: waits('agent'),
        account: waits('account'),
        unknown: waits('unknown'),
      },
      labelled: repo.options.humanMergeLabel !== undefined,
      models: commits.map(modelOf),
    };
  },
  panels({ waits, labelled, models }, { repo }) {
    const counts = [...Map.groupBy(models, (model) => model)].map(
      ([m, all]) => [m, all.length] as const,
    );
    return [
      labelled
        ? {
            type: 'stat',
            label: '人がマージした PR',
            value: waits.person.length,
            unit: '本',
            hint: middle(waits.person),
          }
        : {
            type: 'stat',
            label: '人のアカウントがマージした PR',
            value: waits.account.length,
            unit: '本',
            hint: `${middle(waits.account)}。AI が人のアカウントでマージした分も入る。人がマージする PR のラベルを、設定の humanMergeLabel に書くと分けられる`,
          },
      {
        type: 'stat',
        label: labelled ? 'ボットや AI がマージした PR' : 'ボットがマージした PR',
        value: waits.agent.length,
        unit: '本',
        hint: middle(waits.agent),
      },
      ...(waits.unknown.length === 0
        ? []
        : [
            {
              type: 'stat' as const,
              label: 'だれがマージしたか分からない PR',
              value: waits.unknown.length,
              unit: '本',
              hint: 'GitHub に、マージした人の記録が無い',
            },
          ]),
      {
        type: 'stat',
        label: 'AI の名前があるコミット',
        value: named(models),
        unit: '%',
        hint: `${repo.branch} の ${models.length.toLocaleString('ja-JP')} 個のうち`,
      },
      {
        type: 'table',
        title: 'コミットに書いてある AI の名前',
        head: ['名前', 'コミット'],
        rows: counts.toSorted((a, b) => b[1] - a[1]),
      },
    ];
  },
  overview: (all) => [
    perRepo(
      '全期間',
      [
        '人がマージ',
        'ボットや AI がマージ',
        '人のアカウント（人か AI か不明）',
        '記録が無い',
        'AI の名前があるコミット（%）',
      ],
      all,
      (data) => [
        // ラベルを決めていないリポジトリだけなら、人は 0 本ではなく、分からない
        data.some(({ labelled }) => labelled) ? count(data, 'person') : null,
        count(data, 'agent'),
        count(data, 'account'),
        count(data, 'unknown'),
        [named(data.flatMap((d) => d.models)), data.flatMap((d) => d.models).length],
      ],
    ),
  ],
});
