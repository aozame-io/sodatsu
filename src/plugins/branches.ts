import { GitBranchIcon } from '@najimu/icons/preact';

import { pool } from '../github/client.ts';
import { list, rec, str } from '../json.ts';
import { definePlugin } from '../plugin.ts';
import { DAY } from '../time.ts';

type Data = {
  /** 既定ブランチを除いた数 */
  all: number;
  /** PR は入ったのに、残っている */
  left: number;
  /** 開いている PR があるもの */
  open: number;
  /** どちらでもないものの、最後のコミットからの日数 */
  idle: number[];
  /** 上限で、日付を見ていない数 */
  skipped: number;
};

const PAGE = 100;
/** 日付はコミットを 1 つずつ読まないと分からないので、ここまでにする */
const MOST = 100;
/** これより長く動いていなければ、止まっているとみなす */
const QUIET = 7;

export const branches = definePlugin<Data>({
  name: 'branches',
  title: 'ブランチ',
  icon: GitBranchIcon,
  group: 'レビューと PR',
  follows: 'all',
  lead: `入ったのに残っているものと、${QUIET} 日より長く動いていないもの。`,
  async collect({ repo, period }) {
    const found: { name: string; sha: string }[] = [];
    // oxlint-disable-next-line no-restricted-syntax -- 短いページが来るまで、次のページを読む
    for (let page = 1; ; page += 1) {
      // oxlint-disable-next-line no-await-in-loop -- 上と同じ
      const got = list(await repo.api(`branches?per_page=${PAGE}&page=${page}`));
      found.push(
        ...got.map((row) => ({ name: str(row, 'name'), sha: str(rec(row['commit']), 'sha') })),
      );
      if (got.length < PAGE) break;
    }
    const allPulls = await repo.pulls();
    const pulls = allPulls.filter(({ headRepo }) => headRepo === null || headRepo === repo.name);
    const others = found.filter(({ name }) => name !== repo.branch);
    // 名前は使い回されるので、入った後にコミットが足されたブランチは、残りものとしない
    const heads = new Set(
      pulls.filter(({ merged }) => merged !== null).flatMap(({ shas }) => shas.at(-1) ?? []),
    );
    const working = new Set(
      pulls.filter(({ state }) => state === 'open').map(({ branch }) => branch),
    );
    const left = others.filter(({ name, sha }) => !working.has(name) && heads.has(sha));
    const rest = others.filter(({ name, sha }) => !working.has(name) && !heads.has(sha));
    const idle = await pool(rest.slice(0, MOST), 8, async ({ sha }) => {
      const commit = rec(rec(rec(await repo.api(`commits/${sha}`))['commit'])['committer']);
      return (period.now - Date.parse(str(commit, 'date'))) / DAY;
    });
    return {
      all: others.length,
      left: left.length,
      open: others.length - left.length - rest.length,
      idle,
      skipped: Math.max(0, rest.length - MOST),
    };
  },
  panels({ all, left, open, idle, skipped }) {
    if (all === 0) return [];
    const quiet = idle.filter((days) => days > QUIET).length;
    return [
      {
        type: 'stat',
        label: 'ブランチ',
        value: all,
        unit: '本',
        hint: `既定ブランチを除く。開いている PR のものは ${open} 本`,
      },
      {
        type: 'stat',
        label: 'PR が入ったのに残っている',
        value: left,
        unit: '本',
        hint: '消してよいことが多い',
      },
      {
        type: 'stat',
        label: 'PR が無く、止まっている',
        value: quiet,
        unit: '本',
        hint: `${QUIET} 日より長くコミットが無いもの。PR の無い ${idle.length} 本のうち${skipped > 0 ? `。ほかに、見ていないものが ${skipped} 本` : ''}`,
      },
    ];
  },
});
