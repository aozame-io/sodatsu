import { ClockIcon } from '@najimu/icons/preact';

import { type Gap, gapOf } from '../data/versions.ts';
import { definePlugin, type Panel } from '../plugin.ts';
import { packagesTable } from './fileTables.ts';
import { asks, keyOf, newest, NOT_ASKED, readPackages, UNKNOWN } from './packageParts.ts';
import { perRepo } from './shared.ts';

export type Aged = {
  tool: string;
  name: string;
  use: string;
  version: string;
  latest: string | null;
  gap: Gap | null;
  stopped: boolean;
};
type Data = {
  /** 直接使うものが無ければ、節ごと出さない */
  direct: number;
  /** 聞いていなければ null */
  aged: Aged[] | null;
  /** 聞いたが、答えが無かった数 */
  unread: number;
  /** ロックファイルに無く、いまの版が分からない数 */
  unlocked: number;
};

/** 1 つにつき 1 回か 2 回、外に聞く */
const MOST = 300;
const ROWS = 40;

const count = (aged: readonly Aged[], wanted: (one: Aged) => boolean): number =>
  aged.filter(wanted).length;
/** 1 つも答えが無ければ、0 個とは言わない */
const amount = ({ aged, unread }: Data, wanted: (one: Aged) => boolean): number | string => {
  const known = aged ?? [];
  return known.length === 0 && unread > 0 ? UNKNOWN : count(known, wanted);
};

export const outdated = definePlugin<Data>({
  name: 'outdated',
  title: '古いパッケージ',
  icon: ClockIcon,
  group: 'CI と品質',
  follows: 'all',
  lead: '直接使うパッケージだけを見る。新しい版があっても、すぐ上げるものとは限らない。',
  async collect({ repo }) {
    const { direct, installed } = await readPackages(repo);
    const none = { direct: direct.length, aged: null, unread: 0, unlocked: 0 };
    if (direct.length === 0 || !asks(repo)) return none;
    const versions = newest(installed);
    const known = direct.flatMap((one) => {
      const own = versions.get(keyOf(one));
      return own === undefined ? [] : [{ ...one, version: own.version }];
    });
    const wanted = known.slice(0, MOST);
    const answers = await repo.data.latest(wanted);
    if (answers === null) return none;
    const aged = wanted.flatMap(({ tool, name, use, version }, i): Aged[] => {
      const answer = answers[i] ?? null;
      if (answer === null) return [];
      const { latest, stopped } = answer;
      const gap = latest === null ? null : gapOf(version, latest);
      return [{ tool, name, use, version, latest, gap, stopped }];
    });
    return {
      direct: direct.length,
      aged,
      unread: known.length - aged.length,
      unlocked: direct.length - known.length,
    };
  },
  panels(data) {
    const { direct, aged, unread, unlocked } = data;
    if (direct === 0) return [];
    if (aged === null) return [NOT_ASKED];
    const old = aged
      .filter(({ gap, stopped }) => gap !== null || stopped)
      .toSorted(
        (a, b) =>
          Number(b.stopped) - Number(a.stopped) ||
          Number(b.gap === '大きい版') - Number(a.gap === '大きい版') ||
          Number(b.use === '本番') - Number(a.use === '本番'),
      );
    const panels: Panel[] = [
      {
        type: 'stat',
        label: '新しい版があるパッケージ',
        value: amount(data, ({ gap }) => gap !== null),
        ...(aged.length === 0 && unread > 0 ? {} : { unit: '個' }),
        hint: `調べた ${aged.length} 個のうち。試しの版は、新しい版に数えない`,
      },
      {
        type: 'stat',
        label: '大きい版が出ているパッケージ',
        value: amount(data, ({ gap }) => gap === '大きい版'),
        ...(aged.length === 0 && unread > 0 ? {} : { unit: '個' }),
        hint: '版のいちばん上の数字（0.x なら 2 つ目）が違うもの。使い方が変わることがある',
      },
      {
        type: 'stat',
        label: '非推奨の版',
        value: amount(data, ({ stopped }) => stopped),
        ...(aged.length === 0 && unread > 0 ? {} : { unit: '個' }),
        hint: '使わないように言われているもの。npm の deprecated と、crates.io と PyPI の yanked。Go は見ていない',
      },
    ];
    if (old.length > 0)
      panels.push({
        type: 'table',
        title: '新しくできるパッケージ',
        head: ['パッケージ', 'いま', '新しい版', '違い', '使い道'],
        rows: old
          .slice(0, ROWS)
          .map(({ name, version, latest, gap, use, stopped }) => [
            name,
            version,
            latest,
            [gap, stopped ? '非推奨' : null].filter(Boolean).join('、'),
            use,
          ]),
      });
    const lacks = [
      unread > 0 ? `${unread} 個は、置き場に聞けなかったか、数の上限を越えたので${UNKNOWN}。` : '',
      unlocked > 0 ? `${unlocked} 個は、ロックファイルに無く、いまの版が分からない。` : '',
    ].join('');
    if (lacks !== '') panels.push({ type: 'text', text: lacks });
    return panels;
  },
  tables: ({ aged }) => (aged === null || aged.length === 0 ? [] : [packagesTable(aged)]),
  overview: (all) =>
    all.every(({ data }) => data.aged === null)
      ? []
      : [
          perRepo(
            '直接使うパッケージ',
            ['調べた', '新しい版がある', '大きい版が出ている', '確かめられなかった'],
            all,
            (data) => {
              const asked = data.flatMap(({ aged }) => aged ?? []);
              // 1 つでも調べていなければ、0 個のように見せない
              if (data.every(({ aged }) => aged === null)) return [null, null, null, null];
              return [
                asked.length,
                count(asked, ({ gap }) => gap !== null),
                count(asked, ({ gap }) => gap === '大きい版'),
                data.reduce((n, { unread, unlocked }) => n + unread + unlocked, 0),
              ];
            },
          ),
        ],
});
