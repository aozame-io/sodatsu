/** ラベルと、PR を出した人で分けて見る。 */
import { definePlugin, median, percent, type Plugin, type Pull, type Repo, round1 } from '../../src/index.ts';
import { originOf } from './ai-work.ts';
import { HOUR, linesOf, mergedOf, mid, passes, ratio } from './shared.ts';

/**
 * ほかのプラグインを、条件に合う PR だけで動かす。
 * 既定ブランチの CI やリリースのように、PR ごとでないものは絞られない。
 */
export function narrowed<Data>(plugin: Plugin<Data>, name: string, where: (pr: Pull) => boolean): Plugin<Data> {
  return {
    ...plugin,
    name: `${plugin.name}:${name}`,
    title: `${plugin.title ?? plugin.name}（${name}）`,
    collect: ({ repo, period }) => {
      const only: Repo = { ...repo, pulls: async () => (await repo.pulls()).filter(where) };
      return plugin.collect({ repo: only, period });
    },
  };
}

/** 分類の名前ごとに、ラベルと表示の名前。例: { 種類: { bug: '直し' } } */
export type LabelGroups = Readonly<Record<string, Readonly<Record<string, string>>>>;
type LabelRow = { group: string; name: string; pulls: number; lines: number | null; wait: number | null; passed: string | null };

export const byLabel = (groups: LabelGroups): Plugin<LabelRow[]> =>
  definePlugin<LabelRow[]>({
    name: 'lab-labels',
    title: 'ラベルごと（試作）',
    async collect({ repo }) {
      const pass = await passes(repo);
      const merged = mergedOf(await repo.pulls());
      return Object.entries(groups).flatMap(([group, names]) => {
        const row = (name: string, mine: typeof merged): LabelRow => ({
          group,
          name,
          pulls: mine.length,
          lines: mid(mine.map(linesOf)),
          wait: mid(mine.map((pr) => (pr.merged - pr.created) / 60_000)),
          passed: ratio(mine.map((pr) => pass.get(pr.number) ?? null)),
        });
        const kinds = [...new Set(Object.values(names))].map((name) =>
          row(name, merged.filter((pr) => pr.labels.some((label) => names[label] === name))),
        );
        // 1 つも使っていない分類は出さない
        if (kinds.every(({ pulls }) => pulls === 0)) return [];
        return [...kinds, row('どれも付いていない', merged.filter((pr) => !pr.labels.some((label) => label in names)))];
      });
    },
    panels: (rows) =>
      [...Map.groupBy(rows, ({ group }) => group)].map(([group, mine]) => ({
        type: 'table',
        title: group,
        head: ['ラベル', '入った PR', '行の中央値', '入るまで（分、中央値）', '一発で通った'],
        rows: mine.map(({ name, pulls, lines, wait, passed }) => [name, pulls, lines, wait, passed]),
      })),
  });

type Review = { user: { login: string; type: string } | null; submitted_at?: string };
type Author = { name: string; people: number; withAi: number; open: number; first: number[]; merge: number[] };
type People = { authors: Author[]; bots: number; reviewers: number[]; read: number; none: number };
/** PR 1 本につき 1 回 API を呼ぶので、新しい方から */
const MAX_REVIEWED = 100;

export const authors = definePlugin<People>({
  name: 'lab-authors',
  title: 'PR を出した人とレビュー（試作）',
  lead: '人を比べる表ではない。並びは名前の順。待ちが長い所と、レビューの偏りを見つけるためのもの。',
  async collect({ repo }) {
    const all = await repo.pulls();
    const mine = all.filter(({ author }) => !author.bot && author.login !== '');
    const names = [...new Set(mine.map(({ author }) => author.login))].toSorted();
    // 1 人なら、偏りも待ちの差も無い
    if (names.length < 2) return { authors: [], bots: 0, reviewers: [], read: 0, none: 0 };
    const firsts = new Map<string, number[]>();
    const reviewers = new Map<string, number>();
    const recent = mine.toSorted((a, b) => b.created - a.created).slice(0, MAX_REVIEWED);
    const reviews = await Promise.all(
      recent.map(async (pr) => (await repo.api(`pulls/${pr.number}/reviews?per_page=100`)) as Review[]),
    );
    let none = 0;
    for (const [i, pr] of recent.entries()) {
      const others = (reviews[i] ?? []).filter(
        ({ user, submitted_at }) => user !== null && user.type !== 'Bot' && user.login !== pr.author.login && submitted_at !== undefined,
      );
      for (const who of new Set(others.map(({ user }) => user?.login ?? ''))) reviewers.set(who, (reviewers.get(who) ?? 0) + 1);
      if (others.length === 0) none += 1;
      else {
        const first = Math.min(...others.map(({ submitted_at = '' }) => Date.parse(submitted_at)));
        firsts.set(pr.author.login, [...(firsts.get(pr.author.login) ?? []), (first - pr.created) / HOUR]);
      }
    }
    return {
      authors: names.map((name) => {
        const own = mine.filter(({ author }) => author.login === name);
        const withAi = own.filter((pr) => originOf(pr).tools.length > 0).length;
        return {
          name,
          people: own.length - withAi,
          withAi,
          open: own.filter(({ state }) => state === 'open').length,
          first: firsts.get(name) ?? [],
          merge: mergedOf(own).map((pr) => (pr.merged - pr.created) / HOUR),
        };
      }),
      bots: all.filter(({ author }) => author.bot).length,
      reviewers: [...reviewers.values()].toSorted((a, b) => b - a),
      read: recent.length,
      none,
    };
  },
  panels({ authors: list, bots, reviewers, read, none }) {
    if (list.length === 0) return [];
    const total = reviewers.reduce((a, b) => a + b, 0);
    return [
      {
        type: 'stat',
        label: 'レビューが 1 人に集まっている割合',
        value: percent(reviewers[0] ?? 0, total),
        unit: '%',
        hint: `レビューした人は ${reviewers.length} 人。いちばん多く見た人の分`,
      },
      {
        type: 'stat',
        label: 'ほかの人がレビューしていない PR',
        value: percent(none, read),
        unit: '%',
        hint: `人が出した PR の、新しい方から ${read} 本のうち`,
      },
      { type: 'stat', label: 'ボットが出した PR', value: bots, unit: '本', hint: '下の表には入れない' },
      {
        type: 'table',
        title: '出した人ごとの待ち',
        head: ['出した人', '人だけの PR', 'AI と一緒の PR', '開いたまま', '最初のレビューまで（時間）', '入るまで（時間）'],
        rows: list.map((a) => [a.name, a.people, a.withAi, a.open, round1(median(a.first)), round1(median(a.merge))]),
      },
    ];
  },
});
