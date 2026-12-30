import { LightbulbIcon } from '@najimu/icons/preact';

import { median, numbers, percent, round1, sum, roundHours } from '../math.ts';
import { definePlugin, type Panel } from '../plugin.ts';
import { BUCKET_MS, floor, minutes, short, steps } from '../time.ts';
import { closesOf } from './issues.ts';
import { mergedOf, perRepo } from './shared.ts';

type Row = {
  /** 始まりが分からなければ null */
  start: number | null;
  pulls: number;
  merges: number[];
  items: number;
};
type Data = {
  rows: Row[];
  /** 始まりの時刻が GitHub の外から来た。グラフから時刻が読み取れるので、推移を出さない */
  outside: boolean;
};

const toFirst = (row: Row): number | null =>
  row.start === null || row.merges[0] === undefined ? null : minutes(row.start, row.merges[0]);

export const requests = definePlugin<Data>({
  name: 'requests',
  title: '頼みごと',
  icon: LightbulbIcon,
  group: 'Issue と反応',
  follows: 'all',
  lead: '頼みごとは、PR の本文から辿れる Issue など。その始まりから数える。',
  async collect({ repo }) {
    const own = repo.options.requests;
    const issues = own === undefined ? await repo.issues() : [];
    const starts = new Map<string, number>(
      own === undefined
        ? issues.map((issue) => [String(issue.number), issue.created])
        : Object.entries(own.startedAt).map(([id, at]) => [id, Date.parse(at)]),
    );
    // 2 つ以上閉じていれば、始めに書いてあるもの
    const idOf = (body: string): string | undefined =>
      own?.pattern === undefined
        ? closesOf(body, repo.name)[0]?.toString()
        : own.pattern.exec(body)?.[1];
    const groups = Map.groupBy(await repo.pulls(), (pr) => idOf(pr.body));
    const rows = [...groups].flatMap(([id, pulls]): Row[] => {
      // Issue の一覧に無い番号は、消えた Issue か、PR を指している
      if (id === undefined || (own === undefined && !starts.has(id))) return [];
      const done = mergedOf(pulls);
      return [
        {
          start: starts.get(id) ?? null,
          pulls: pulls.length,
          merges: done.map((pr) => pr.merged).toSorted((a, b) => a - b),
          items: sum(done.map((pr) => pr.items)),
        },
      ];
    });
    return { rows, outside: own !== undefined };
  },
  panels({ rows, outside }, { period }) {
    if (rows.length === 0) return [];
    const first = numbers(rows.map(toFirst));
    const hours = median(first);
    const done = rows.filter((row) => row.merges.length > 0);
    const panels: Panel[] = [
      {
        type: 'stat',
        label: '頼みごと',
        value: rows.length,
        unit: '件',
        hint: `1 件あたり PR ${round1(sum(rows.map((row) => row.pulls)) / rows.length)} 本`,
      },
      {
        type: 'stat',
        label: '頼んでから最初のマージまで',
        value: hours === null ? null : roundHours(hours / 60),
        unit: '時間',
        hint: `中央値。1 時間以内は ${percent(first.filter((m) => m <= 60).length, first.length) ?? '—'}%`,
      },
      {
        type: 'stat',
        label: '1 件から出た改善項目',
        value: median(done.map((row) => row.items)),
        unit: '個',
        hint: `中央値。合わせて ${sum(done.map((row) => row.items))} 個`,
      },
    ];
    const spans = rows.flatMap(({ start, merges }) => {
      const end = merges.at(-1);
      return start === null || end === undefined ? [] : [[start, end] as const];
    });
    if (!outside && spans.length > 0) {
      const { bucket, tz, now } = period;
      const from = floor(Math.min(...spans.map(([start]) => start)), bucket, tz);
      const points = steps(from, now, BUCKET_MS[bucket]).map((at) => ({
        label: short(at, bucket, tz),
        value: spans.filter(([s, e]) => s < at + BUCKET_MS[bucket] && e >= at).length,
      }));
      const title = `${period.bucketLabel}ごとの、同時に進んでいた頼みごと`;
      panels.push({ type: 'line', title, unit: '件', points });
    }
    return panels;
  },
  overview(all) {
    if (all.every(({ data }) => data.rows.length === 0)) return [];
    return [
      perRepo('全期間', ['件数', '最初のマージまで'], all, (data) => {
        const rows = data.flatMap((d) => d.rows);
        const first = numbers(rows.map(toFirst));
        const middle = median(first);
        return [
          rows.length,
          [middle === null ? null : roundHours(middle / 60), first.length, '時間'],
        ];
      }),
    ];
  },
});
