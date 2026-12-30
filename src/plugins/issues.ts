/** Issue とマイルストーン。使っていないリポジトリでは何も出さない。 */
import { BugIcon } from '@najimu/icons/preact';

import { median, percent, quantile, round1 } from '../math.ts';
import { definePlugin, type Panel } from '../plugin.ts';
import { DAY } from '../time.ts';
import { dayOf, mergedOf, passes, perRepo, ratio } from './shared.ts';

export type Milestone = {
  title: string;
  due: number | null;
  total: number;
  done: number;
  /** 日付を読めた数。PR を途中までしか読んでいないと、total より少ない */
  read: number;
  late: number;
  closedAt: number[];
  since: number;
};
type Data = {
  issues: number;
  /** 立ってから、閉じる PR のうち最後のものが入るまで（日） */
  days: number[];
  linked: { yes: (boolean | null)[]; no: (boolean | null)[] };
  /** 閉じる PR が入った Issue の数と、その後に開き直されたもの */
  solved: number;
  reopened: number;
  milestones: Milestone[];
};

/** 本文の「Closes #12, fixes #13」。repo（owner/name）の Issue の URL と「owner/name#12」も読む。コードの中に書いた例は読まない */
export function closesOf(body: string, repo: string): number[] {
  const text = body.replaceAll(/```[\s\S]*?```|`[^`\n]*`|<!--[\s\S]*?-->/gu, '');
  const found = text.matchAll(
    /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?):?\s+(?:https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/issues\/|([\w.-]+\/[\w.-]+)?#)(\d+)/giu,
  );
  const own = [...found].filter(
    ([, url, short]) => (url ?? short ?? repo).toLowerCase() === repo.toLowerCase(),
  );
  return [...new Set(own.map((match) => Number(match[3])))];
}

const WEEKS = 6;
/** 直近の週ごとに閉じた数の、多い方と少ない方で割る。遅い方が 0 なら、遅い側は見通せない */
export function forecast(
  { total, done, read, closedAt, since }: Milestone,
  now: number,
): { early: number; late: number | null } | null {
  // 閉じた日を一部しか知らないと、実際より遅く見える
  if (read < total) return null;
  const weeks = Math.min(WEEKS, Math.floor((now - since) / (7 * DAY)));
  if (total === done || weeks < 3 || closedAt.length < 5) return null;
  const counts = Array.from(
    { length: weeks },
    (_, i) =>
      closedAt.filter((at) => at > now - (i + 1) * 7 * DAY && at <= now - i * 7 * DAY).length,
  );
  const [slow, fast] = [quantile(counts, 0.25) ?? 0, quantile(counts, 0.75) ?? 0];
  if (fast === 0) return null;
  const at = (pace: number): number => now + ((total - done) / pace) * 7 * DAY;
  return { early: at(fast), late: slow === 0 ? null : at(slow) };
}

export const issues = definePlugin<Data>({
  name: 'issues',
  title: 'Issue とマイルストーン',
  icon: BugIcon,
  group: 'Issue と反応',
  follows: 'all',
  lead: 'Issue と PR のつながりは、PR の本文の「Closes #12」などで見る。画面の横の欄や、コミットの文だけでつないだものは分からない。',
  async collect({ repo }) {
    const allIssues = await repo.data.issues();
    const own = new Map(allIssues.map((issue) => [issue.number, issue]));
    const allMilestones = await repo.data.milestones();
    const milestones = allMilestones.filter(({ state }) => state === 'open');
    if (own.size === 0 && milestones.length === 0)
      return {
        issues: 0,
        days: [],
        linked: { yes: [], no: [] },
        solved: 0,
        reopened: 0,
        milestones: [],
      };

    const events = await repo.data.events();
    // マイルストーンには PR も入る
    const rows = [...own.values(), ...(await repo.data.pulls())];
    const pass = await passes(repo);
    const linked: Data['linked'] = { yes: [], no: [] };
    const solvedAt = new Map<number, number>();
    mergedOf(await repo.pulls()).forEach((pr) => {
      const closes = closesOf(pr.body, repo.name).filter((number) => own.has(number));
      linked[closes.length > 0 ? 'yes' : 'no'].push(pass.get(pr.number) ?? null);
      closes.forEach((number) => {
        solvedAt.set(number, Math.max(solvedAt.get(number) ?? 0, pr.merged));
      });
    });
    const reopened = new Set(
      events.flatMap(({ event, at, number }) =>
        event === 'reopened' && at > (solvedAt.get(number) ?? Infinity) ? [number] : [],
      ),
    );
    return {
      issues: own.size,
      days: [...solvedAt].flatMap(([number, at]) => {
        const created = own.get(number)?.createdAt ?? Infinity;
        // 開き直して 2 回直したものは、最後の PR まで
        return at >= created ? [(at - created) / DAY] : [];
      }),
      linked,
      solved: solvedAt.size,
      reopened: reopened.size,
      milestones: milestones.map((m) => {
        const mine = rows.filter(({ milestone }) => milestone === m.number);
        const since = m.createdAt;
        const inside = new Set(mine.map(({ number }) => number));
        const late = events.filter(
          ({ event, milestone, number, at }) =>
            event === 'milestoned' &&
            milestone === m.title &&
            inside.has(number) &&
            at > since + 7 * DAY,
        );
        return {
          title: m.title,
          due: m.dueAt,
          // PR を途中までしか読んでいなくても、GitHub の数なら合う
          total: m.openIssues + m.closedIssues,
          done: m.closedIssues,
          read: mine.length,
          late: new Set(late.map(({ number }) => number)).size,
          closedAt: mine.flatMap(({ closedAt }) => closedAt ?? []),
          since,
        };
      }),
    };
  },
  panels({ issues: count, days, linked, solved, reopened, milestones }, { period }) {
    const panels: Panel[] = [];
    if (count > 0)
      panels.push(
        {
          type: 'stat',
          label: 'Issue が立ってから、直す PR が入るまで',
          value: round1(median(days)),
          unit: '日',
          hint: `中央値。直す PR が入った ${solved} 件`,
        },
        {
          type: 'stat',
          label: 'Issue につながった PR',
          value: percent(linked.yes.length, linked.yes.length + linked.no.length),
          unit: '%',
          hint: `一発で通ったのは、つながった PR で ${ratio(linked.yes) ?? '—'}、ほかで ${ratio(linked.no) ?? '—'}`,
        },
        {
          type: 'stat',
          label: '入れた後に開き直された Issue',
          value: percent(reopened, solved),
          unit: '%',
          hint: `${reopened} / ${solved} 件`,
        },
      );
    const used = milestones.filter(({ total }) => total > 0);
    if (used.length > 0)
      panels.push(
        {
          type: 'table',
          title: '開いているマイルストーン',
          head: [
            'マイルストーン',
            '終わった',
            '割合（%）',
            '期限まで（日）',
            '1 週間より後に足された',
            '終わる見込み（予測）',
          ],
          rows: used.map((m) => {
            const guess = forecast(m, period.now);
            const range =
              guess === null
                ? null
                : `${dayOf(guess.early, period.tz)} 〜 ${guess.late === null ? '見通せない' : dayOf(guess.late, period.tz)}`;
            return [
              m.title,
              `${m.done} / ${m.total}`,
              percent(m.done, m.total),
              m.due === null ? '期限なし' : Math.ceil((m.due - period.now) / DAY),
              m.late,
              m.done === m.total
                ? '全部終わっている（閉じ忘れ？）'
                : (range ??
                  (m.read < m.total ? '読んでいない PR があるので言えない' : 'まだ言えない')),
            ];
          }),
        },
        {
          type: 'text',
          text: `見込みは、残りを、直近 ${WEEKS} 週の週ごとに閉じた数（少なめの週と多めの週）で割っただけの予測。これから足される分は入っていない。`,
        },
      );
    return panels;
  },
  overview: (all) => {
    if (all.every(({ data }) => data.issues === 0)) return [];
    return [
      perRepo(
        '全期間',
        ['Issue', '直す PR が入るまで（日）', '入れた後に開き直された（%）'],
        all,
        (data) => {
          const days = data.flatMap((d) => d.days);
          const solved = data.reduce((n, d) => n + d.solved, 0);
          return [
            data.reduce((n, d) => n + d.issues, 0),
            [round1(median(days)), days.length],
            [
              percent(
                data.reduce((n, d) => n + d.reopened, 0),
                solved,
              ),
              solved,
            ],
          ];
        },
      ),
    ];
  },
});
