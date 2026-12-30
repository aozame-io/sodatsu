/** 環境ごとの、いちばん新しいデプロイが出せたか。GitHub のデプロイを使っているときだけ出す。 */
import { RocketIcon } from '@najimu/icons/preact';

import type { LatelyData } from '../data/types.ts';
import { definePlugin, type Finding } from '../plugin.ts';
import { asOf, dayHour } from './shared.ts';

type Place = {
  name: string;
  /** 結果がまだなら null */
  ok: boolean | null;
  /** 読んだ中で、最後に出せた時刻とコミット */
  passed: { at: number; sha: string } | null;
  tried: number;
};
type Data = { places: Place[] };

function placeOf({ environment, deployments }: LatelyData): Place | null {
  const [last] = deployments;
  if (last === undefined) return null;
  // いちばん新しいものが出している途中なら、その前の結果も、いまの状態を教える
  const settled = deployments.find(({ result }) => result !== null);
  const passed = deployments.find(({ result }) => result === 'success');
  return {
    name: environment,
    ok: settled === undefined ? null : settled.result === 'success',
    passed:
      passed === undefined
        ? null
        : { at: passed.finishedAt ?? passed.createdAt, sha: passed.sha.slice(0, 7) },
    tried: last.createdAt,
  };
}
const wordOf = ({ ok }: Place): string => {
  if (ok === null) return 'まだ決まっていない';
  return ok ? '出せた' : '落ちた';
};

export const deployStatus = definePlugin<Data>({
  name: 'deploy-status',
  title: 'デプロイのいま',
  icon: RocketIcon,
  group: '稼働',
  follows: 'all',
  lead: '環境ごとの、いちばん新しいデプロイの結果。出せたことが分かるだけで、出したものが動いているかは「サイトの稼働」で見る。',
  async collect({ repo }) {
    const all = await repo.data.lately();
    return { places: all.map(placeOf).filter((place) => place !== null) };
  },
  panels({ places }, { period }) {
    if (places.length === 0) return [];
    const fell = places.filter(({ ok }) => ok === false).length;
    const at = (time: number | undefined): string | null =>
      time === undefined ? null : dayHour(time, period);
    return [
      {
        type: 'stat',
        label: '最後のデプロイが落ちた環境',
        value: fell,
        unit: '個',
        hint: `${places.length} 個のうち。${asOf(period.now, period.tz)}`,
      },
      {
        type: 'table',
        title: `環境ごと（${asOf(period.now, period.tz)}）`,
        head: ['環境', '最後の結果', '最後に始めた', '最後に出せた', '出ているコミット'],
        rows: places.map((place) => [
          place.name,
          wordOf(place),
          at(place.tried),
          at(place.passed?.at),
          place.passed?.sha ?? null,
        ]),
      },
    ];
  },
  tables: ({ places }) =>
    places.length === 0
      ? []
      : [
          {
            id: 'deploys-now',
            title: 'デプロイのいま',
            about: '環境 1 つが 1 行。いちばん新しいデプロイの結果で、期間を選んでも変わらない。',
            columns: [
              { id: 'environment', title: '環境', type: 'text' },
              { id: 'state', title: '最後の結果', type: 'text' },
              { id: 'fell', title: '落ちた', type: 'flag' },
              { id: 'passed', title: '最後に出せた', type: 'time' },
              { id: 'sha', title: '出ているコミット', type: 'text' },
            ],
            rows: places.map((place) => [
              place.name,
              wordOf(place),
              place.ok === false,
              place.passed?.at ?? null,
              place.passed?.sha ?? null,
            ]),
          },
        ],
  findings: ({ places }) =>
    places.flatMap(({ name, ok }): Finding[] =>
      ok === false ? [{ text: `環境「${name}」の最後のデプロイが落ちた`, tone: 'bad' }] : [],
    ),
});
