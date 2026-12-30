import { WarningIcon } from '@najimu/icons/preact';

import { type Advisory, LEVEL_ORDER } from '../data/packages.ts';
import { definePlugin, type Panel } from '../plugin.ts';
import { advisoriesTable } from './fileTables.ts';
import { asks, keyOf, NOT_ASKED, readPackages, UNKNOWN } from './packageParts.ts';
import { perRepo } from './shared.ts';

type Data = {
  /** 直接か間接に使うものが無ければ、節ごと出さない */
  uses: boolean;
  /** 聞いていなければ null */
  found: (Advisory & { direct: string | null })[] | null;
  /** 聞いた数 */
  asked: number;
  /** 聞けなかった数 */
  unread: number;
  /** 版が分からず、聞けなかった直接のパッケージ */
  unlocked: number;
  odd: number;
};
const ROWS = 40;

const packages = (found: readonly Advisory[]): number =>
  new Set(found.map(({ installed }) => `${keyOf(installed)} ${installed.version}`)).size;
/** 一部しか聞けなければ、見つかった数は「以上」。1 つも見つからなければ、問題が無いとは言えない */
function amount({ found, asked, unread }: Data): string | number {
  const count = packages(found ?? []);
  if (asked === 0 || (unread > 0 && count === 0)) return UNKNOWN;
  return unread > 0 ? `${count} 個以上` : count;
}

export const advisories = definePlugin<Data>({
  name: 'advisories',
  title: '弱点のあるパッケージ',
  icon: WarningIcon,
  group: 'CI と品質',
  follows: 'all',
  // 直していない弱点を、世の中に知らせることになる
  internal: true,
  lead: '公開されている弱点の一覧（OSV）に載っている版を、依存の依存まで探す。載っていても、このリポジトリの使い方で当たるとは限らない。',
  async collect({ repo }) {
    const { direct, installed, odd } = await readPackages(repo);
    const uses = direct.length + installed.length > 0;
    const got = uses && asks(repo) ? await repo.data.advisories(installed) : null;
    const useOf = new Map(direct.map((one) => [keyOf(one), one.use]));
    const locked = new Set(installed.map(keyOf));
    return {
      uses,
      found:
        got?.found.map((one) => ({ ...one, direct: useOf.get(keyOf(one.installed)) ?? null })) ??
        null,
      asked: installed.length,
      unread: got?.unread ?? 0,
      unlocked: direct.filter((one) => !locked.has(keyOf(one))).length,
      odd,
    };
  },
  panels(data) {
    const { uses, found, asked, unread, unlocked, odd } = data;
    if (!uses) return [];
    if (found === null) return [NOT_ASKED];
    const value = amount(data);
    const read = (asked - unread).toLocaleString('ja-JP');
    const panels: Panel[] = [
      {
        type: 'stat',
        label: '弱点が見つかったパッケージ',
        value,
        ...(typeof value === 'number' ? { unit: '個' } : {}),
        hint: `調べた ${read} 個のうち。版が違えば別に数える`,
      },
    ];
    if (found.length > 0)
      panels.push(
        {
          type: 'table',
          title: '重さごとの弱点',
          head: ['重さ', '弱点', '直った版がある'],
          rows: LEVEL_ORDER.map((level) => {
            const mine = found.filter((one) => one.level === level);
            return [level, mine.length, mine.filter(({ fixed }) => fixed !== null).length];
          }),
        },
        {
          type: 'table',
          title: '見つかった弱点',
          head: ['パッケージ', 'いま', '直った版', '重さ', '使い道', '番号'],
          rows: found
            .slice(0, ROWS)
            .map(({ installed, fixed, level, direct, id }) => [
              installed.name,
              installed.version,
              fixed,
              level,
              direct ?? '間接',
              id,
            ]),
        },
      );
    const lacks = [
      unread > 0 ? `${unread} 個は、弱点の一覧に聞けなかった。` : '',
      unlocked > 0 ? `直接使う ${unlocked} 個は、ロックファイルに無く、版が分からない。` : '',
      odd > 0 ? `${odd} 個は、git などから入れていて、版で調べられない。` : '',
    ].join('');
    if (lacks !== '')
      panels.push({ type: 'text', text: `${lacks}この分は、問題が無いのではなく、${UNKNOWN}。` });
    return panels;
  },
  tables: ({ found }) => (found === null || found.length === 0 ? [] : [advisoriesTable(found)]),
  overview: (all) =>
    all.every(({ data }) => data.found === null)
      ? []
      : [
          perRepo(
            'いま入っているパッケージの弱点',
            ['弱点が見つかった', '重大か高', UNKNOWN],
            all,
            (data) => {
              if (data.some(({ found, asked }) => found === null || asked === 0))
                return [null, null, null];
              const found = data.flatMap((d) => d.found ?? []);
              const lacks = data.reduce((n, d) => n + d.unread + d.unlocked + d.odd, 0);
              const heavy = found.filter(({ level }) => level === '重大' || level === '高');
              const unsure = data.some(({ unread }) => unread > 0);
              return [
                unsure && found.length === 0 ? null : packages(found),
                unsure && heavy.length === 0 ? null : packages(heavy),
                lacks,
              ];
            },
          ),
        ],
});
