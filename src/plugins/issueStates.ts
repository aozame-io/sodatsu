/** Issue の状態。開いた数と閉じた数、開いたままの長さ、返事の無いもの、直す PR。 */
import { CircleAlertIcon } from '@najimu/icons/preact';

import { ENOUGH, changes } from '../findings.ts';
import { median, round1 } from '../math.ts';
import { inside, type Span } from '../period.ts';
import { definePlugin, type Panel } from '../plugin.ts';
import { DAY, short } from '../time.ts';
import { closesOf } from './issues.ts';
import { issueTables, NO_LABEL } from './issueTables.ts';
import { grid, perRepo, spanCell } from './shared.ts';

/** これだけ動きが無ければ、止まっているとみなす（日） */
const STILL = 30;
/** 表とラベルに並べる数 */
const TOP = 15;

export type IssueRow = {
  number: number;
  title: string;
  url: string;
  created: number;
  closed: number | null;
  /** 最後に変わった時刻。ラベルやコメントでも動く */
  updated: number;
  labels: string[];
  /** GitHub の、閉じた訳。completed・not_planned・duplicate など */
  reason: string | null;
  comments: number;
  /** 担当の人が決まっている */
  assigned: boolean;
  /** 立てた人でもボットでもない人が、最初に書いた時刻。まだなら null */
  replied: number | null;
  /** 会話を全部は読めていないので、返事が無いとは言えない */
  partly: boolean;
  /** 本文で、これを閉じると書いた、開いている PR の数 */
  pulls: number;
};

const AGES = [
  ['1日まで', 1],
  ['1週間まで', 7],
  ['1か月まで', 30],
  ['3か月まで', 90],
  ['1年まで', 365],
  ['1年より長い', Infinity],
] as const;

const days = (from: number, to: number): number => Math.max(0, to - from) / DAY;
const openAt = (rows: readonly IssueRow[], at: number): number =>
  rows.filter(({ created, closed }) => created <= at && (closed ?? Infinity) > at).length;
const closedIn = (rows: readonly IssueRow[], span: Span): number[] =>
  rows.flatMap(({ created, closed }) =>
    closed !== null && inside(closed, span) ? [days(created, closed)] : [],
  );
const openedIn = (rows: readonly IssueRow[], span: Span): IssueRow[] =>
  rows.filter(({ created }) => inside(created, span));
const repliesIn = (rows: readonly IssueRow[], span: Span): number[] =>
  openedIn(rows, span).flatMap(({ created, replied, partly }) =>
    replied === null || partly ? [] : [days(created, replied) * 24],
  );
const middle = (values: readonly number[]): number | null => round1(median(values));
const silent = ({ replied, partly }: IssueRow): boolean => replied === null && !partly;

function byLabel(open: readonly IssueRow[]) {
  const found = Map.groupBy(
    open.flatMap(({ labels }) => (labels.length === 0 ? [NO_LABEL] : labels)),
    (label) => label,
  );
  return [...found]
    .map(([label, all]) => ({ label, value: all.length }))
    .toSorted((a, b) => b.value - a.value)
    .slice(0, TOP);
}

export const issueStates = definePlugin<IssueRow[]>({
  name: 'issue-states',
  title: 'Issue の状態',
  icon: CircleAlertIcon,
  group: 'Issue と反応',
  follows: 'term',
  lead: '返事は、立てた人でもボットでもない人の、最初のコメント。閉じて開き直したものは、最後に閉じた時刻だけで数える。',
  async collect({ repo }) {
    const all = await repo.data.issues();
    if (all.length === 0) return [];
    const [comments, pulls] = [await repo.data.comments(), await repo.pulls()];
    const said = Map.groupBy(
      comments.filter(({ kind }) => kind === 'conversation'),
      ({ number }) => number,
    );
    const open = pulls.filter(({ state }) => state === 'open');
    const closing = Map.groupBy(
      open.flatMap(({ body }) => closesOf(body, repo.name)),
      (number) => number,
    );
    return all.map((issue): IssueRow => {
      const talk = said.get(issue.number) ?? [];
      const others = talk.filter(
        ({ author: { login, bot } }) => !bot && login !== '' && login !== issue.author.login,
      );
      return {
        number: issue.number,
        title: issue.title,
        url: `https://github.com/${repo.name}/issues/${issue.number}`,
        created: issue.createdAt,
        closed: issue.closedAt,
        updated: issue.updatedAt,
        labels: issue.labels,
        reason: issue.stateReason,
        comments: issue.comments,
        assigned: issue.assignees.length > 0,
        replied: others.length === 0 ? null : Math.min(...others.map(({ createdAt }) => createdAt)),
        partly: talk.length < issue.comments,
        pulls: closing.get(issue.number)?.length ?? 0,
      };
    });
  },
  panels(rows, { period }) {
    if (rows.length === 0) return [];
    const { now, last, prev, label, bucket, tz } = period;
    const open = rows.filter(({ closed }) => closed === null);
    const unanswered = open.filter(silent);
    const waiting = unanswered.toSorted((a, b) => a.created - b.created).slice(0, TOP);
    const { ticks, label: width } = grid(Math.min(...rows.map(({ created }) => created)), period);
    const count = (times: readonly (number | null)[]) =>
      ticks.map(({ label: tick, span }) => ({
        label: tick,
        value: times.filter((at) => inside(at, span)).length,
      }));
    const closed = closedIn(rows, last);
    const dropped = rows.filter(
      ({ reason, closed: at }) =>
        (reason === 'not_planned' || reason === 'duplicate') && inside(at, last),
    ).length;
    const panels: Panel[] = [
      {
        type: 'stat',
        label: '開いている Issue',
        value: open.length,
        unit: '件',
        hint: `${STILL}日より長く動きの無いもの ${open.filter(({ updated }) => days(updated, now) > STILL).length} 件、直す PR が開いているもの ${open.filter(({ pulls }) => pulls > 0).length} 件`,
        compare: { prev: openAt(rows, last[0]), better: 'down' },
      },
      {
        type: 'stat',
        label: '開いた Issue',
        value: openedIn(rows, last).length,
        unit: '件',
        hint: `直近${label}`,
        compare: { prev: openedIn(rows, prev).length },
      },
      {
        type: 'stat',
        label: '閉じた Issue',
        value: closed.length,
        unit: '件',
        hint: `直近${label}。そのうち、やらないと決めたか、ほかと同じだったもの ${dropped} 件`,
        compare: { prev: closedIn(rows, prev).length },
      },
      {
        type: 'stat',
        label: '閉じるまでの時間',
        value: middle(closed),
        unit: '日',
        hint: `直近${label}に閉じた ${closed.length} 件の中央値`,
        compare: { prev: middle(closedIn(rows, prev)), better: 'down' },
      },
      {
        type: 'stat',
        label: '最初の返事まで',
        value: middle(repliesIn(rows, last)),
        unit: '時間',
        hint: `直近${label}に開いて、返事があったものの中央値`,
        compare: { prev: middle(repliesIn(rows, prev)), better: 'down' },
      },
      {
        type: 'stat',
        label: '返事の無い Issue',
        value: unanswered.length,
        unit: '件',
        hint: '開いているもののうち',
      },
      {
        type: 'bars',
        title: `${width}ごとの、開いた Issue`,
        unit: '件',
        points: count(rows.map(({ created }) => created)),
      },
      {
        type: 'bars',
        title: `${width}ごとの、閉じた Issue`,
        unit: '件',
        points: count(rows.map((row) => row.closed)),
      },
      {
        type: 'line',
        title: '開いている Issue の数の推移',
        unit: '件',
        points: ticks.map(({ label: tick, span: [, to] }) => ({
          label: tick,
          value: openAt(rows, to),
        })),
      },
    ];
    if (open.length === 0) return panels;
    panels.push(
      {
        type: 'bars',
        title: '開いている Issue の、開いてからの長さ',
        unit: '件',
        horizontal: true,
        points: AGES.map(([name, most], i) => ({
          label: name,
          value: open.filter(({ created }) => {
            const age = days(created, now);
            return age <= most && age > (AGES[i - 1]?.[1] ?? -1);
          }).length,
        })),
      },
      {
        type: 'bars',
        title: '開いている Issue の、ラベルごとの数',
        unit: '件',
        horizontal: true,
        points: byLabel(open),
      },
    );
    if (waiting.length > 0)
      panels.push({
        type: 'table',
        title:
          unanswered.length > TOP
            ? `返事の無い Issue（古い順に ${TOP} 件）`
            : '返事の無い Issue（古い順）',
        head: ['Issue', '開いてから', '動いてから', '直す PR（開いているもの）'],
        rows: waiting.map(({ number, created, updated, pulls }) => [
          `#${number}`,
          spanCell(created, now),
          spanCell(updated, now),
          pulls,
        ]),
      });
    panels.push({
      type: 'text',
      text: `開いている Issue は、${short(now, bucket === 'week' ? 'day' : 'hour', tz)}の時点のもの。1 件にラベルが 2 つあれば、両方に数える。`,
    });
    return panels;
  },
  overview: (all, { period: { last, label } }) =>
    all.every(({ data }) => data.length === 0)
      ? []
      : [
          perRepo(
            `いまと、直近${label}`,
            ['開いている', '返事が無い', '開いた', '閉じた', '閉じるまで（日）'],
            all,
            (data) => {
              const rows = data.flat();
              const open = rows.filter(({ closed }) => closed === null);
              const closed = closedIn(rows, last);
              return [
                open.length,
                open.filter(silent).length,
                openedIn(rows, last).length,
                closed.length,
                [middle(closed), closed.length],
              ];
            },
          ),
        ],
  tables: (rows, { period }) => (rows.length === 0 ? [] : issueTables(rows, period.now)),
  findings(rows, { period }) {
    const side = (span: Span) => {
      const closed = closedIn(rows, span);
      return { value: middle(closed), count: closed.length };
    };
    // Issue をあまり使っていないリポジトリに、毎回「比べる数が無い」と書かない
    if (side(period.last).count < ENOUGH) return [];
    return changes(
      [
        {
          label: 'Issue を閉じるまでの時間（中央値）',
          kind: 'amount',
          unit: '日',
          better: 'down',
          least: 1,
          counter: '件',
          last: side(period.last),
          prev: side(period.prev),
        },
      ],
      period.label,
    );
  },
});
