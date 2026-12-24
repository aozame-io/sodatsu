/** Issue とマイルストーン。使っていないリポジトリでは何も出さない。 */
import { definePlugin, median, type Panel, percent, quantile, round1 } from '../../src/index.ts';
import { allPages, DAY, dayOf, mergedOf, passes, ratio } from './shared.ts';

type RawIssue = { number: number; created_at: string; closed_at: string | null; pull_request?: object; milestone?: { number: number } | null };
type RawEvent = { event: string; created_at: string; issue?: { number: number }; milestone?: { title: string } };
type RawMilestone = { number: number; title: string; state: string; created_at: string; due_on: string | null };

type Issue = { number: number; created: number; closed: number | null; milestone: number | null };
export type Milestone = { title: string; due: number | null; total: number; done: number; late: number; closedAt: number[]; since: number };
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

/** 本文の「Closes #12, fixes #13」。コードの中に書いた例は読まない */
export function closesOf(body: string): number[] {
  const text = body.replaceAll(/```[\s\S]*?```|`[^`\n]*`|<!--[\s\S]*?-->/g, '');
  return [...new Set([...text.matchAll(/\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?):?\s+#(\d+)/gi)].map(([, n]) => Number(n)))];
}

const WEEKS = 6;
/** 直近の週ごとに閉じた数の、多い方と少ない方で割る。遅い方が 0 なら、遅い側は見通せない */
export function forecast({ total, done, closedAt, since }: Milestone, now: number): { early: number; late: number | null } | null {
  const weeks = Math.min(WEEKS, Math.floor((now - since) / (7 * DAY)));
  if (total === done || weeks < 3 || closedAt.length < 5) return null;
  const counts = Array.from({ length: weeks }, (_, i) =>
    closedAt.filter((at) => at > now - (i + 1) * 7 * DAY && at <= now - i * 7 * DAY).length,
  );
  const [slow, fast] = [quantile(counts, 0.25) ?? 0, quantile(counts, 0.75) ?? 0];
  if (fast === 0) return null;
  const at = (pace: number): number => now + ((total - done) / pace) * 7 * DAY;
  return { early: at(fast), late: slow === 0 ? null : at(slow) };
}

export const issues = definePlugin<Data>({
  name: 'lab-issues',
  title: 'Issue とマイルストーン（試作）',
  lead: 'Issue と PR のつながりは、PR の本文の「Closes #12」などで見る。画面の横の欄だけでつないだものは分からない。',
  async collect({ repo }) {
    const raw = await allPages<RawIssue>(repo, 'issues?state=all');
    const rows: Issue[] = raw.map((row) => ({
      number: row.number,
      created: Date.parse(row.created_at),
      closed: row.closed_at === null ? null : Date.parse(row.closed_at),
      milestone: row.milestone?.number ?? null,
    }));
    const pulls = new Set(raw.flatMap((row) => (row.pull_request === undefined ? [] : [row.number])));
    const own = new Map(rows.filter(({ number }) => !pulls.has(number)).map((issue) => [issue.number, issue]));
    const milestones = await allPages<RawMilestone>(repo, 'milestones?state=open');
    if (own.size === 0 && milestones.length === 0)
      return { issues: 0, days: [], linked: { yes: [], no: [] }, solved: 0, reopened: 0, milestones: [] };

    // 出来事は新しい方から。古いものは切れるので、上限まで
    const events = await allPages<RawEvent>(repo, 'issues/events');
    const pass = await passes(repo);
    const linked: Data['linked'] = { yes: [], no: [] };
    const solvedAt = new Map<number, number>();
    for (const pr of mergedOf(await repo.pulls())) {
      const closes = closesOf(pr.body).filter((number) => own.has(number));
      linked[closes.length > 0 ? 'yes' : 'no'].push(pass.get(pr.number) ?? null);
      for (const number of closes) solvedAt.set(number, Math.max(solvedAt.get(number) ?? 0, pr.merged));
    }
    const reopened = new Set(
      events.flatMap(({ event, created_at, issue }) => {
        const at = issue === undefined ? undefined : solvedAt.get(issue.number);
        return event === 'reopened' && issue !== undefined && at !== undefined && Date.parse(created_at) > at ? [issue.number] : [];
      }),
    );
    return {
      issues: own.size,
      days: [...solvedAt].flatMap(([number, at]) => {
        const created = own.get(number)?.created ?? Infinity;
        // 開き直して 2 回直したものは、最後の PR まで
        return at >= created ? [(at - created) / DAY] : [];
      }),
      linked,
      solved: solvedAt.size,
      reopened: reopened.size,
      milestones: milestones.map((m) => {
        const mine = rows.filter(({ milestone }) => milestone === m.number);
        const since = Date.parse(m.created_at);
        const inside = new Set(mine.map(({ number }) => number));
        const late = events.filter(
          ({ event, milestone, issue, created_at }) =>
            event === 'milestoned' && milestone?.title === m.title && issue !== undefined && inside.has(issue.number) && Date.parse(created_at) > since + 7 * DAY,
        );
        return {
          title: m.title,
          due: m.due_on === null ? null : Date.parse(m.due_on),
          total: mine.length,
          done: mine.filter(({ closed }) => closed !== null).length,
          late: new Set(late.map(({ issue }) => issue?.number)).size,
          closedAt: mine.flatMap(({ closed }) => closed ?? []),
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
          head: ['マイルストーン', '終わった', '割合（%）', '期限まで（日）', '1 週間より後に足された', '終わる見込み（予測）'],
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
              m.done === m.total ? '全部終わっている（閉じ忘れ？）' : (range ?? 'まだ言えない'),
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
});
