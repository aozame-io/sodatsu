import { RepeatIcon } from '@najimu/icons/preact';

import type { Red, Run } from '../github/runs.ts';
import { median, numbers, percent, round1 } from '../math.ts';
import { perBucket } from '../period.ts';
import { definePlugin } from '../plugin.ts';
import { type Counted, countKind, mergedOf, perRepo, UNTOLD } from './shared.ts';

type Data = {
  merged: number;
  fixes: number | null;
  missed: number;
  mainRuns: Run[];
  pullRuns: Run[];
  red: Red[];
};

function tally(runs: readonly Run[]) {
  const fails = runs.filter((run) => run.conclusion === 'failure').length;
  const all = fails + runs.filter((run) => run.conclusion === 'success').length;
  return { fails, all, pct: percent(fails, all) };
}
const failRate = (runs: readonly Run[]): Counted => [tally(runs).pct, tally(runs).all];
const show = (value: number | null): string => value?.toLocaleString('ja-JP') ?? '—';

export const rework = definePlugin<Data>({
  name: 'rework',
  title: 'やり直し',
  icon: RepeatIcon,
  group: 'CI と品質',
  follows: 'all',
  async collect({ repo }) {
    const merged = mergedOf(await repo.pulls());
    return {
      merged: merged.length,
      fixes: merged.length === 0 ? 0 : countKind(merged, '直し'),
      missed: merged.filter((pr) => pr.kind === null).length,
      mainRuns: await repo.mainRuns(),
      pullRuns: await repo.pullRuns(),
      red: await repo.red(),
    };
  },
  panels({ merged, fixes, missed, mainRuns, pullRuns, red }, { repo, period }) {
    const [main, pulls] = [tally(mainRuns), tally(pullRuns)];
    const minutes = numbers(red.map((span) => span.minutes));
    const longest = minutes.length === 0 ? null : Math.max(...minutes);
    const failed = mainRuns.filter((run) => run.conclusion === 'failure').map((run) => run.start);
    return [
      {
        type: 'stat',
        label: '直しの PR',
        value: fixes === null ? null : percent(fixes, merged),
        unit: '%',
        hint:
          fixes === null
            ? UNTOLD
            : `${show(fixes)} / ${show(merged)} 本${missed === 0 ? '' : `。見分けられない ${show(missed)} 本も入れて割っている`}`,
      },
      {
        type: 'stat',
        label: `${repo.branch} の CI が落ちた割合`,
        value: main.pct,
        unit: '%',
        hint: `${show(main.fails)} / ${show(main.all)} 回`,
      },
      {
        type: 'stat',
        label: '赤かった区間',
        value: red.length,
        unit: '回',
        hint: `中央値 ${show(round1(median(minutes)))} 分、最長 ${show(longest)} 分`,
      },
      {
        type: 'stat',
        label: 'PR の CI が落ちた割合',
        value: pulls.pct,
        unit: '%',
        hint: `${show(pulls.fails)} / ${show(pulls.all)} 回`,
      },
      {
        type: 'bars',
        title: `${period.bucketLabel}ごとの、${repo.branch} の CI が落ちた回数`,
        unit: '回',
        points: perBucket(failed, period),
      },
    ];
  },
  overview: (all) => [
    perRepo(
      '全期間',
      ['既定ブランチの CI 落ち（%）', 'PR の CI 落ち（%）', '赤かった区間'],
      all,
      (data) => [
        failRate(data.flatMap((d) => d.mainRuns)),
        failRate(data.flatMap((d) => d.pullRuns)),
        data.reduce((s, d) => s + d.red.length, 0),
      ],
    ),
  ],
});
