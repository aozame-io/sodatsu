/** 既定ブランチのワークフローが、いま通っているか。落ちていれば、いつから落ちたままか。 */
import { ActivityIcon } from '@najimu/icons/preact';

import type { RunData } from '../data/types.ts';
import { outcomeOf } from '../github/runs.ts';
import { roundHours } from '../math.ts';
import { definePlugin, type Finding, type Panel } from '../plugin.ts';
import { HOUR } from '../time.ts';
import { lengthText } from '../units.ts';
import { asOf, dayHour } from './shared.ts';

/** PR の回は、既定ブランチと同じ名前のフォークのブランチからも走る */
const ofPull = ({ event }: RunData): boolean => event.startsWith('pull_request');

export type Status = {
  name: string;
  state: 'success' | 'failure';
  /** 落ちていれば、続けて落ちた最初の回が終わった時刻 */
  since: number | null;
  /** since より前に、通った回がある。無ければ、もっと前から落ちているかもしれない */
  known: boolean;
  /** 続けて落ちた回 */
  streak: number;
  passed: number | null;
  ran: number;
  /** いま走っている回がある */
  running: boolean;
  /** 使われない間に GitHub が止めたか、人が止めた */
  stopped: boolean;
};
type Data = { rows: Status[]; now: number };

/** 終わりの時刻が分からなければ、始まり */
const endOf = ({ endedAt, startedAt }: RunData): number => endedAt ?? startedAt;

/** 1 つのワークフローの今。取り消した回と飛ばした回は、通ったとも落ちたとも言えないので見ない */
export function statusOf(name: string, runs: readonly RunData[], stopped = false): Status | null {
  const sorted = runs.toSorted((a, b) => a.createdAt - b.createdAt);
  const settled = sorted.filter(({ conclusion }) =>
    ['success', 'failure'].includes(outcomeOf(conclusion)),
  );
  const last = settled.at(-1);
  if (last === undefined) return null;
  const passedAt = settled.findLastIndex(({ conclusion }) => conclusion === 'success');
  const falls = settled.slice(passedAt + 1);
  const [first] = falls;
  const passed = settled[passedAt];
  return {
    name,
    state: first === undefined ? 'success' : 'failure',
    since: first === undefined ? null : endOf(first),
    known: passed !== undefined,
    streak: falls.length,
    passed: passed === undefined ? null : endOf(passed),
    ran: endOf(last),
    running: sorted.some(
      ({ conclusion, createdAt }) => conclusion === null && createdAt >= last.createdAt,
    ),
    stopped,
  };
}

const failing = (rows: readonly Status[]): Status[] =>
  rows.filter(({ state, stopped }) => state === 'failure' && !stopped);
/** 1 時間からは、時間までにする。分まで要る数字ではない */
const long = ({ since, known }: Status, now: number): string => {
  if (since === null) return '';
  const spent = Math.max(0, (now - since) / 60_000);
  return `${lengthText(spent < 60 ? spent : Math.floor(spent / 60) * 60, true)}${known ? '' : '以上'}`;
};
const order = (a: Status, b: Status): number =>
  Number(a.stopped) - Number(b.stopped) ||
  Number(b.state === 'failure') - Number(a.state === 'failure') ||
  (a.since ?? 0) - (b.since ?? 0) ||
  b.ran - a.ran;
const wordOf = ({ state, stopped, running }: Status): string => {
  if (stopped) return '止めてある';
  return `${state === 'failure' ? '落ちている' : '通っている'}${running ? '（いま実行中）' : ''}`;
};

export const ciStatus = definePlugin<Data>({
  name: 'ci-status',
  title: 'いまの CI',
  icon: ActivityIcon,
  group: '稼働',
  follows: 'all',
  lead: '既定ブランチで動くワークフローの、いちばん新しい結果。レポートを作った時点のもので、開いている間は変わらない。',
  async collect({ repo, period }) {
    // 設定の ci は PR の検査を決めるもの。夜の定期の回や公開が落ちたままなのも見せたいので、全部を見る
    const runs =
      repo.options.ci === undefined
        ? await repo.data.runs()
        : await repo.data.branchRuns(repo.branch);
    const flows = await repo.data.workflows();
    const own = runs.filter(
      (run) =>
        run.branch === repo.branch &&
        !ofPull(run) &&
        (run.headRepo === null || run.headRepo === repo.name),
    );
    const rows = [...Map.groupBy(own, ({ file }) => file)].flatMap(([file, list]) => {
      const flow = flows.find((one) => one.file === file);
      // もう無いワークフローは、最後に落ちていても、直しようが無い
      if (flow === undefined ? flows.length > 0 : flow.gone) return [];
      const name = list.at(-1)?.workflow ?? file;
      return statusOf(name, list, flow?.stopped) ?? [];
    });
    return { rows: rows.toSorted(order), now: period.now };
  },
  panels({ rows, now }, { repo, period }) {
    if (rows.length === 0) return [];
    const bad = failing(rows);
    const longest = bad.toSorted((a, b) => (a.since ?? 0) - (b.since ?? 0))[0];
    const time = (at: number | null): string | null => (at === null ? null : dayHour(at, period));
    const panels: Panel[] = [
      {
        type: 'stat',
        label: `いまの ${repo.branch}`,
        value: bad.length === 0 ? '通っている' : '落ちている',
        hint: asOf(now, period.tz),
      },
      {
        type: 'stat',
        label: '落ちているワークフロー',
        value: bad.length,
        unit: '個',
        headline: true,
        hint: `動いている ${rows.filter(({ stopped }) => !stopped).length} 個のうち。${asOf(now, period.tz)}`,
      },
    ];
    if (longest !== undefined)
      panels.push({
        type: 'stat',
        label: 'いちばん長く落ちたまま',
        value: long(longest, now),
        hint: `「${longest.name}」。続けて ${longest.streak} 回`,
      });
    panels.push({
      type: 'table',
      title: `ワークフローごとの、いまの状態（${asOf(now, period.tz)}）`,
      head: ['ワークフロー', 'いま', '落ちて', '続けて', '最後に通った', '最後に動いた'],
      rows: rows.map((row) => [
        row.name,
        wordOf(row),
        long(row, now) || null,
        row.streak || null,
        time(row.passed),
        time(row.ran),
      ]),
    });
    return panels;
  },
  tables: ({ rows, now }) => [
    {
      id: 'ci-now',
      title: 'いまの CI',
      about: '既定ブランチのワークフロー 1 つが 1 行。レポートを作った時点の状態。',
      columns: [
        { id: 'workflow', title: 'ワークフロー', type: 'text' },
        { id: 'state', title: 'いま', type: 'text' },
        { id: 'fell', title: '落ちている', type: 'flag' },
        { id: 'hours', title: '落ちたままの長さ', type: 'number', unit: '時間' },
        { id: 'streak', title: '続けて落ちた回', type: 'number', unit: '回' },
        { id: 'passed', title: '最後に通った', type: 'time' },
        { id: 'ran', title: '最後に動いた', type: 'time' },
      ],
      rows: rows.map((row) => [
        row.name,
        row.stopped ? '止めてある' : row.state === 'failure' ? '落ちている' : '通っている',
        row.state === 'failure' && !row.stopped,
        row.since === null ? 0 : roundHours((now - row.since) / HOUR),
        row.streak,
        row.passed,
        row.ran,
      ]),
    },
  ],
  overview: (all, { period }) => {
    if (all.every(({ data }) => data.rows.length === 0)) return [];
    return [
      {
        type: 'table',
        title: `リポジトリごとの、いまの CI（${asOf(period.now, period.tz)}）`,
        head: ['リポジトリ', 'いま', '落ちているワークフロー', 'いちばん長く落ちたまま'],
        rows: all.map(({ repo, data: { rows, now } }) => {
          const bad = failing(rows);
          const [longest] = bad.toSorted((a, b) => (a.since ?? 0) - (b.since ?? 0));
          if (rows.length === 0) return [repo, 'CI が無い', null, null];
          return [
            repo,
            bad.length === 0 ? '通っている' : '落ちている',
            bad.length === 0 ? 0 : bad.map(({ name }) => name).join('、'),
            longest === undefined ? null : long(longest, now),
          ];
        }),
      },
    ];
  },
  findings: ({ rows, now }, { repo }) =>
    failing(rows).map((row): Finding => ({
      text: `${repo.branch} の「${row.name}」が、${long(row, now)}落ちたまま（続けて ${row.streak} 回）`,
      tone: 'bad',
    })),
});
