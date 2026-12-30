import { UsersIcon } from '@najimu/icons/preact';

import { median, percent, round1 } from '../math.ts';
import { definePlugin } from '../plugin.ts';
import { modelOf, NO_MODEL } from '../rules.ts';
import { mergedOf, perRepo, wait } from './shared.ts';

type Data = { human: number[]; other: number[]; models: string[] };

const named = (models: readonly string[]): number | null =>
  percent(models.filter((model) => model !== NO_MODEL).length, models.length);
const middle = (values: readonly number[]): string =>
  `開いてからマージまで ${round1(median(values))?.toLocaleString('ja-JP') ?? '—'} 分（中央値）`;

export const people = definePlugin<Data>({
  name: 'people',
  title: '人と AI',
  icon: UsersIcon,
  group: '人と AI',
  follows: 'all',
  async collect({ repo }) {
    const merged = mergedOf(await repo.pulls());
    const commits = await repo.commits();
    return {
      human: merged.filter((pr) => pr.byHuman).map(wait),
      other: merged.filter((pr) => !pr.byHuman).map(wait),
      models: commits.map(modelOf),
    };
  },
  panels({ human, other, models }, { repo }) {
    const counts = [...Map.groupBy(models, (model) => model)].map(
      ([m, all]) => [m, all.length] as const,
    );
    return [
      {
        type: 'stat',
        label: '人がマージした PR',
        value: human.length,
        unit: '本',
        hint: middle(human),
      },
      {
        type: 'stat',
        label: 'ボットや AI がマージした PR',
        value: other.length,
        unit: '本',
        hint: middle(other),
      },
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
      ['人がマージ', 'ボットや AI がマージ', 'AI の名前があるコミット（%）'],
      all,
      (data) => [
        data.flatMap((d) => d.human).length,
        data.flatMap((d) => d.other).length,
        [named(data.flatMap((d) => d.models)), data.flatMap((d) => d.models).length],
      ],
    ),
  ],
});
