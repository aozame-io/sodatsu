import { LogInIcon } from '@najimu/icons/preact';

import { changes } from '../findings.ts';
import type { Landing } from '../github/landed.ts';
import type { Repo } from '../github/repo.ts';
import { median, percent, sum, roundHours } from '../math.ts';
import { byBucket, inside, type Span } from '../period.ts';
import { definePlugin, type Panel } from '../plugin.ts';
import { aiNames, categoryOf, isCounted, TESTS, viewpointOf } from '../rules.ts';
import { minutes } from '../time.ts';
import { type Counted, lines, mid, perRepo, share } from './shared.ts';

/** 変えたファイルを読む、直接入れた変更の数。1 つごとに API を呼ぶので、新しい方から */
const LIMIT = 100;

/** 既定ブランチに入った変更 1 つ。読んでいないか、分からないものは null */
type Row = {
  at: number;
  direct: boolean;
  lines: number | null;
  tests: boolean | null;
  /** 入れた後の既定ブランチの CI を落としたか */
  broke: boolean | null;
  viewpoint: string;
  by: 'ボット' | 'AI と' | '人だけ';
  /** 次のリリースまでの分 */
  released: number | null;
};
type Data = { rows: Row[]; cut: boolean };

/** 1 本の PR が rebase でいくつも並んでいても、変更は 1 つ。最初のコミットは、直接入れるしかないので除く */
function changesOf(landings: readonly Landing[]): Landing[] {
  const out = new Map<string | number, Landing>();
  landings.forEach((one) => {
    if (one.pull !== null || one.commit.parents.length > 0)
      out.set(one.pull ?? one.commit.sha, one);
  });
  return [...out.values()].toSorted((a, b) => a.at - b.at);
}

/** 既定ブランチに入った変更。古い順 */
export async function landed(repo: Repo): Promise<Landing[]> {
  const pulls = await repo.pulls();
  const commits = await repo.landings();
  // PR を途中までしか読んでいなければ、それより前に入った PR が、直接入れたものに見えてしまう
  const whole = repo.data
    .coverage()
    .every(({ data, gaps }) => data !== 'pulls' || gaps.length === 0);
  const from = whole ? 0 : pulls.reduce((least, { created }) => Math.min(least, created), Infinity);
  return changesOf(commits).filter(({ at }) => at >= from);
}

/** 入れた後の CI を落としたか。走っていなければ null */
export function brokeBy(conclusions: readonly (string | null)[]): boolean | null {
  if (conclusions.includes('failure')) return true;
  return conclusions.includes('success') ? false : null;
}

const only = (rows: readonly Row[], direct: boolean): Row[] =>
  rows.filter((row) => row.direct === direct);
const broke = (rows: readonly Row[]): Counted => {
  const { value, count } = share(rows.map((row) => row.broke));
  return [value, count];
};
const middle = (rows: readonly Row[]): Counted => {
  const known = rows.flatMap((row) => row.lines ?? []);
  return [mid(known), known.length];
};
const within = (rows: readonly Row[], span: Span): Row[] =>
  rows.filter(({ at }) => inside(at, span));
const directly = (rows: readonly Row[]): number | null =>
  percent(only(rows, true).length, rows.length);

export const direct = definePlugin<Data>({
  name: 'direct',
  title: 'PR を使わずに入れた変更',
  icon: LogInIcon,
  group: 'レビューと PR',
  follows: 'term',
  lead: 'PR を通すほうが良い、という数字ではない。PR の数字に入っていない分が、どれだけあるかを見る。',
  async collect({ repo }) {
    const pulls = await repo.pulls();
    const found = await landed(repo);
    const mine = found.filter(({ pull }) => pull === null);
    if (mine.length === 0) return { rows: [], cut: false };
    repo.notes.push(
      `${repo.branch} に入った変更 ${found.length} 個のうち ${mine.length} 個（${percent(mine.length, found.length)}%）は PR を使っていないので、PR の数字には入っていない。`,
    );
    const chosen = mine.filter(({ commit }) => !commit.merge).slice(-LIMIT);
    const files = await repo.data.commitFiles(chosen.map(({ commit }) => commit.sha));
    const changed = new Map(chosen.map(({ commit }, i) => [commit.sha, files[i] ?? []]));
    const byNumber = new Map(pulls.map((pr) => [pr.number, pr]));
    const results = Map.groupBy(await repo.mainRuns(), ({ sha }) => sha);
    const releases = await repo.releases();
    const { categories } = repo;
    return {
      cut: chosen.length < mine.length,
      rows: found.map(({ commit, at, pull }): Row => {
        const pr = byNumber.get(pull ?? 0);
        const own = changed.get(commit.sha);
        const ran = (results.get(commit.sha) ?? []).map(({ conclusion }) => conclusion);
        const counted = own?.filter(({ name }) =>
          isCounted(categoryOf(name, categories), categories),
        );
        const ai = pr?.ai ?? aiNames(commit.message).length > 0;
        const bot = (pr?.author ?? commit.author)?.bot === true;
        const next = releases.find((release) => release >= at);
        return {
          at,
          direct: pull === null,
          lines:
            pr === undefined
              ? counted === undefined
                ? null
                : sum(counted.map((f) => f.additions + f.deletions))
              : lines(pr),
          tests:
            pr?.tests ?? own?.some(({ name }) => categoryOf(name, categories) === TESTS) ?? null,
          broke: brokeBy(ran),
          viewpoint: pr?.viewpoint ?? viewpointOf(commit.message.split('\n', 1)[0] ?? ''),
          by: bot ? 'ボット' : ai ? 'AI と' : '人だけ',
          released: next === undefined ? null : minutes(at, next),
        };
      }),
    };
  },
  panels({ rows, cut }, { repo, period }) {
    if (rows.length === 0) return [];
    const mine = only(rows, true);
    const last = within(rows, period.last);
    const waits = mine.flatMap(({ released }) => released ?? []);
    const viewpoints = [...Map.groupBy(mine, ({ viewpoint }) => viewpoint)].toSorted(
      (a, b) => b[1].length - a[1].length,
    );
    const ways = [
      ['PR', only(rows, false)],
      ['直接', mine],
    ] as const;
    const panels: Panel[] = [
      {
        type: 'stat',
        label: 'PR を使わずに入れた変更',
        value: directly(last),
        unit: '%',
        hint: `直近${period.label}に ${repo.branch} へ入った ${last.length} 個のうち。全期間は ${directly(rows)}%（${mine.length} / ${rows.length} 個）`,
        compare: { prev: directly(within(rows, period.prev)) },
      },
    ];
    if (waits.length > 0)
      panels.push({
        type: 'stat',
        label: '直接入れてからリリースまで',
        value: roundHours((median(waits) ?? 0) / 60),
        unit: '時間',
        hint: `中央値。リリースに入った ${waits.length} 個で測る`,
      });
    panels.push(
      {
        type: 'stacked',
        title: `${period.bucketLabel}ごとの、${repo.branch} に入った変更`,
        unit: '個',
        series: ways.map(([name]) => name),
        points: byBucket(rows, ({ at }) => at, period).map(({ label, items }) => ({
          label,
          values: [only(items, false).length, only(items, true).length],
        })),
      },
      {
        type: 'table',
        title: '入れ方ごとの違い（全期間）',
        head: [
          '入れ方',
          '変更',
          `${repo.branch} の CI を落とした（%）`,
          'CI が走った変更',
          '行数の中央値',
          'テストも変えた（%）',
        ],
        rows: ways.map(([name, own]) => {
          const [rate, ran] = broke(own);
          return [
            name,
            own.length,
            rate,
            ran,
            middle(own)[0],
            share(own.map(({ tests }) => tests)).value,
          ];
        }),
      },
    );
    // 観点の付いた題名を使っていなければ、全部「その他」になる
    if (viewpoints.length > 1)
      panels.push({
        type: 'table',
        title: '直接入れた変更の観点',
        head: ['観点', '変更', '割合（%）'],
        rows: viewpoints.map(([name, own]) => [name, own.length, percent(own.length, mine.length)]),
      });
    panels.push({
      type: 'table',
      title: '直接入れたのは誰か',
      head: ['誰が', '変更', '割合（%）'],
      rows: (['人だけ', 'AI と', 'ボット'] as const).map((by) => {
        const own = mine.filter((row) => row.by === by).length;
        return [by, own, percent(own, mine.length)];
      }),
    });
    if (cut)
      panels.push({
        type: 'text',
        text: `直接入れた変更の行数とテストは、新しい方から ${LIMIT} 個までと、マージでないものだけを調べた。`,
      });
    return panels;
  },
  overview: (all) =>
    all.every(({ data }) => data.rows.length === 0)
      ? []
      : [
          perRepo(
            '全期間',
            [
              '直接入れた変更',
              '入った変更のうち（%）',
              'CI を落とした（直接、%）',
              'CI を落とした（PR、%）',
            ],
            all,
            (data) => {
              const rows = data.flatMap((d) => d.rows);
              const mine = only(rows, true);
              return [
                mine.length,
                [directly(rows), rows.length],
                broke(mine),
                broke(only(rows, false)),
              ];
            },
          ),
        ],
  findings({ rows }, { period }) {
    const side = (span: Span) => {
      const own = within(rows, span);
      return { value: directly(own), count: own.length };
    };
    const found = changes(
      [
        {
          label: 'PR を使わずに入れた変更の割合',
          kind: 'percent',
          unit: '%',
          counter: '個',
          last: side(period.last),
          prev: side(period.prev),
        },
      ],
      period.label,
    );
    return found.filter(({ tone }) => tone !== 'thin');
  },
});
