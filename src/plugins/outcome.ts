import { StarIcon } from '@najimu/icons/preact';

import { list, num, rec } from '../json.ts';
import { sum } from '../math.ts';
import { definePlugin, type Panel } from '../plugin.ts';
import { DAY } from '../time.ts';
import { perRepo } from './shared.ts';

type Data = {
  stars: number;
  forks: number;
  issues: number;
  npm: string | null;
  downloads: number | null;
};

const day = (at: number): string => new Date(at).toISOString().slice(0, 10);

/** npm が 1 回で返す長さ（18 か月）まで */
async function downloads(name: string, created: number, now: number): Promise<number | null> {
  const from = Math.max(created - DAY, now - 540 * DAY);
  const url = `https://api.npmjs.org/downloads/range/${day(from)}:${day(now)}/${name}`;
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    return sum(list(rec(await res.json())['downloads']).map((row) => num(row, 'downloads')));
  } catch {
    return null;
  }
}

export const outcome = definePlugin<Data>({
  name: 'outcome',
  title: 'アウトカム',
  icon: StarIcon,
  group: 'Issue と反応',
  follows: 'all',
  async collect({ repo, period }) {
    const { npm } = repo.options;
    const issues = await repo.issues();
    return {
      stars: repo.stars,
      forks: repo.forks,
      issues: issues.filter((issue) => issue.outside).length,
      npm: npm ?? null,
      downloads: npm === undefined ? null : await downloads(npm, repo.created, period.now),
    };
  },
  panels(data) {
    const panels: Panel[] = [
      { type: 'stat', label: 'GitHub のスター', value: data.stars },
      { type: 'stat', label: 'フォーク', value: data.forks },
      { type: 'stat', label: '外からの Issue', value: data.issues },
    ];
    if (data.npm !== null)
      panels.push({
        type: 'stat',
        label: `${data.npm} のダウンロード`,
        value: data.downloads,
        hint: 'npm が数え終えた日まで。長くて 540 日。CI や写しを置くサーバーの取得も入るので、使っている人の数ではない',
      });
    return panels;
  },
  overview: (all) => [
    perRepo('今の数', ['スター', 'フォーク', '外からの Issue'], all, (data) => [
      sum(data.map((d) => d.stars)),
      sum(data.map((d) => d.forks)),
      sum(data.map((d) => d.issues)),
    ]),
  ],
});
