/** サイトが動いているか。sodatsu ping か、ほかの監視の道具が残した記録から出す。 */
import { ServerIcon } from '@najimu/icons/preact';

import type { UptimeData } from '../data/types.ts';
import { type Outage, outagesOf } from '../data/uptime.ts';
import { median, quantile } from '../math.ts';
import { byBucket, inside, type Period, type Span } from '../period.ts';
import { definePlugin, type Finding, type Panel } from '../plugin.ts';
import { HOUR, minutes } from '../time.ts';
import { asOf, dayHour, perRepo, spanCell } from './shared.ts';

/** 表に並べる、落ちていた区間の数 */
const TOP = 15;
/** 記録がこれより長く途切れたら、止まっているとみなす。GitHub の定期の回は、遅れたり抜けたりする */
const QUIET = 2 * HOUR;

type Row = UptimeData;
type Site = {
  name: string;
  ok: boolean;
  reason: string | null;
  last: number;
  /** 記録が途切れている。いまの状態は分からない */
  stale: boolean;
  down: Outage | undefined;
};
type Data = { rows: Row[]; sites: Site[]; outages: Outage[] };

function siteOf(name: string, rows: readonly Omit<Row, 'id'>[], now: number): Site {
  const last = rows.at(-1);
  const gaps = rows.slice(1).map(({ at }, i) => at - (rows[i]?.at ?? at));
  const wait = Math.max(QUIET, 3 * (median(gaps) ?? 0));
  const at = last?.at ?? 0;
  return {
    name,
    ok: last?.ok === true,
    reason: last?.reason ?? null,
    last: at,
    stale: now - at > wait,
    down: undefined,
  };
}

const okRate = (rows: readonly Row[]): number | null => {
  if (rows.length === 0) return null;
  // 99.97% を 100% に丸めない
  const down = rows.filter(({ ok }) => !ok).length;
  return down === 0 ? 100 : Math.floor(((rows.length - down) / rows.length) * 10_000) / 100;
};
const speed = (rows: readonly Row[], p: number): number | null => {
  const value = quantile(
    rows.flatMap(({ ok, ms }) => (ok && ms !== null ? [ms] : [])),
    p,
  );
  return value === null ? null : Math.round(value);
};
const within = (rows: readonly Row[], span: Span): Row[] =>
  rows.filter(({ at }) => inside(at, span));
const nowWord = ({ ok, stale, reason }: Site): string => {
  if (stale) return '分からない（記録が途切れている）';
  return ok ? '動いている' : `落ちている${reason === null ? '' : `（${reason}）`}`;
};
const summary = (sites: readonly Site[]): string => {
  const down = sites.filter(({ ok, stale }) => !ok && !stale).length;
  if (down > 0) return `${down} 個が落ちている`;
  return sites.some(({ stale }) => stale) ? '分からない' : '動いている';
};

export const uptime = definePlugin<Data>({
  name: 'uptime',
  title: 'サイトの稼働',
  icon: ServerIcon,
  group: '稼働',
  follows: 'term',
  lead: '決めた URL を、ときどき確かめた記録。確かめた回と回の間に落ちていたかは分からないので、動いていた時間の割合ではない。',
  async collect({ repo, period }) {
    const all = await repo.data.uptime();
    const rows = all.filter(({ at }) => at <= period.now);
    const groups = [...Map.groupBy(rows, ({ site }) => site)];
    const outages = groups.flatMap(([, own]) => outagesOf(own));
    return {
      rows,
      sites: groups.map(([name, own]) => ({
        ...siteOf(name, own, period.now),
        down: outages.find(({ site, to }) => site === name && to === null),
      })),
      outages: outages.toSorted((a, b) => b.from - a.from),
    };
  },
  panels({ rows, sites, outages }, { period }) {
    if (sites.length === 0) return [];
    const [last, prev] = [within(rows, period.last), within(rows, period.prev)];
    const newest = Math.max(...sites.map((site) => site.last));
    const recent = outages.filter(
      ({ from, to }) => inside(to ?? period.now, period.last) || inside(from, period.last),
    );
    const panels: Panel[] = [
      {
        type: 'stat',
        label: 'いまのサイト',
        value: summary(sites),
        hint: `最後に確かめたのは ${asOf(newest, period.tz)}`,
        headline: true,
      },
      {
        type: 'stat',
        label: '確かめて、動いていた割合',
        value: okRate(last),
        unit: '%',
        hint: `直近の ${last.length} 回のうち`,
        compare: { prev: okRate(prev), better: 'up' },
      },
      {
        type: 'stat',
        label: '答えが返るまで',
        value: speed(last, 0.5),
        unit: 'ミリ秒',
        hint: '中央値。動いていた回だけ。確かめた場所からの速さで、使う人の速さではない',
        compare: { prev: speed(prev, 0.5), better: 'down' },
      },
      {
        type: 'table',
        title: `サイトごと、直近${period.label}`,
        head: ['サイト', 'いま', '最後に確かめた', '動いていた割合（%）', '答え（ミリ秒）', '回'],
        rows: sites.map((site) => {
          const own = last.filter((row) => row.site === site.name);
          return [
            site.name,
            nowWord(site),
            dayHour(site.last, period),
            okRate(own),
            speed(own, 0.5),
            own.length,
          ];
        }),
      },
      {
        type: 'bars',
        title: `${period.bucketLabel}ごとの、落ちていた回`,
        unit: '回',
        points: byBucket(rows, ({ at }) => at, period).map(({ label, items }) => ({
          label,
          value: items.filter(({ ok }) => !ok).length,
        })),
      },
    ];
    if (recent.length > 0) panels.push(outagesTable(recent, period));
    return panels;
  },
  tables: ({ rows, outages }, { period }) =>
    rows.length === 0
      ? []
      : [
          {
            id: 'uptime',
            title: 'サイトの稼働確認',
            about: 'サイトを 1 回確かめた結果が 1 行。確かめていない間のことは入らない。',
            time: 'at',
            columns: [
              { id: 'site', title: 'サイト', type: 'text' },
              { id: 'at', title: '確かめた時刻', type: 'time' },
              { id: 'ok', title: '動いていた', type: 'flag' },
              { id: 'fell', title: '落ちていた', type: 'flag' },
              { id: 'status', title: 'HTTP の番号', type: 'number' },
              { id: 'ms', title: '答えが返るまで', type: 'number', unit: 'ミリ秒' },
              { id: 'reason', title: '落ちた訳', type: 'text' },
            ],
            rows: rows.map(({ site, at, ok, status, ms, reason }) => [
              site,
              at,
              ok,
              !ok,
              status,
              ms,
              reason,
            ]),
          },
          {
            id: 'outages',
            title: 'サイトが落ちていた所',
            about:
              '続けて落ちていた区間が 1 行。続いているものの長さは、レポートを作った時点まで。',
            time: 'from',
            columns: [
              { id: 'site', title: 'サイト', type: 'text' },
              { id: 'from', title: '気づいた時刻', type: 'time' },
              { id: 'to', title: '戻った時刻', type: 'time' },
              { id: 'open', title: '続いている', type: 'flag' },
              { id: 'minutes', title: '長さ', type: 'number', unit: '分' },
            ],
            rows: outages.map(({ site, from, to }) => [
              site,
              from,
              to,
              to === null,
              minutes(from, to ?? period.now),
            ]),
          },
        ],
  overview: (all, { period }) => {
    if (all.every(({ data }) => data.sites.length === 0)) return [];
    return [
      perRepo(
        `直近${period.label}`,
        ['いまのサイト', '動いていた割合（%）', '答えまでの中央値（ミリ秒）', '落ちた回数'],
        all,
        (data) => {
          const sites = data.flatMap((one) => one.sites);
          const rows = within(
            data.flatMap((one) => one.rows),
            period.last,
          );
          return [
            sites.length === 0 ? null : summary(sites),
            [okRate(rows), rows.length],
            [speed(rows, 0.5), rows.length],
            data.flatMap((one) => one.outages).filter(({ from }) => inside(from, period.last))
              .length,
          ];
        },
      ),
    ];
  },
  findings: ({ sites }, { period }) =>
    sites.flatMap(({ name, stale, down }): Finding[] => {
      if (stale)
        return [
          {
            text: `「${name}」の稼働の記録が途切れていて、いま動いているか分からない`,
            tone: 'bad',
          },
        ];
      if (down === undefined) return [];
      return [
        { text: `「${name}」が、${spanCell(down.from, period.now)}前から落ちている`, tone: 'bad' },
      ];
    }),
});

const outagesTable = (outages: readonly Outage[], period: Period): Panel => ({
  type: 'table',
  title: `直近${period.label}に落ちていた所${outages.length > TOP ? `（${outages.length} 回のうち、新しい方から ${TOP} 回）` : ''}`,
  head: ['サイト', '気づいた時刻', '長さ', '戻った時刻'],
  rows: outages
    .slice(0, TOP)
    .map(({ site, from, to }) => [
      site,
      dayHour(from, period),
      spanCell(from, to ?? period.now),
      to === null ? '続いている' : dayHour(to, period),
    ]),
});
