import { CheckCheckIcon } from '@najimu/icons/preact';

import { changes, ENOUGH } from '../findings.ts';
import { numbers, percent, sum } from '../math.ts';
import { inside, type Span } from '../period.ts';
import { definePlugin, type Finding } from '../plugin.ts';
import { type Counted, firstPass, perRepo, share, UNTOLD } from './shared.ts';

type Row = {
  merged: number | null;
  viewpoint: string;
  /** 機能か直し。見分けられなければ null */
  work: boolean | null;
  tests: boolean;
  ai: boolean;
  firstPass: boolean | null;
  ciFails: number | null;
  comments: number;
};

const merged = (rows: readonly Row[]): Row[] => rows.filter((row) => row.merged !== null);
const passed = (rows: readonly Row[]) => share(merged(rows).map((row) => row.firstPass));
const counted = ({ value, count }: ReturnType<typeof share>): Counted => [value, count];
const mean = (values: readonly number[]): number | null =>
  values.length === 0 ? null : Math.round((sum(values) / values.length) * 100) / 100;

function byViewpoint(rows: readonly Row[]) {
  return [...new Set(rows.map((row) => row.viewpoint))]
    .map((name) => {
      const mine = rows.filter((row) => row.viewpoint === name);
      return {
        name,
        closed: mine.length,
        mergedPct: percent(merged(mine).length, mine.length),
        pass: passed(mine),
      };
    })
    .toSorted((a, b) => b.closed - a.closed);
}

export const agentPulls = definePlugin<Row[]>({
  name: 'agent-pulls',
  title: 'PR の通り方',
  icon: CheckCheckIcon,
  group: 'CI と品質',
  follows: 'all',
  lead: '量ではなく、受け入れられた仕事で見る数字。AI のエージェントが出す PR の研究で使われているものに合わせた。',
  async collect({ repo }) {
    const allPulls = await repo.pulls();
    const pulls = allPulls.filter((pr) => pr.state !== 'open');
    const checks = await repo.checks();
    const comments = await repo.comments();
    return pulls.map((pr) => ({
      merged: pr.merged,
      viewpoint: pr.viewpoint,
      work: pr.kind === null ? null : pr.kind !== 'その他',
      tests: pr.tests,
      ai: pr.ai,
      firstPass: firstPass(checks.get(pr.number)),
      ciFails: checks.get(pr.number)?.fails ?? null,
      comments: comments.get(pr.number) ?? 0,
    }));
  },
  panels(rows, { repo }) {
    if (rows.length === 0) return [];
    const done = merged(rows);
    const work = done.filter((row) => row.work === true);
    const pass = passed(rows);
    return [
      {
        type: 'stat',
        label: '一発で通った PR',
        value: pass.value,
        unit: '%',
        hint: `CI が一度も落ちず、入れた後も ${repo.branch} を落とさなかった PR。CI が走った ${pass.count} 本のうち`,
      },
      {
        type: 'stat',
        label: 'マージされた割合',
        value: percent(done.length, rows.length),
        unit: '%',
        hint: `閉じた ${rows.length} 本のうち。残りはマージせずに閉じた`,
      },
      {
        type: 'stat',
        label: 'テストも一緒に変えた PR',
        value: share(work.map((row) => row.tests)).value,
        unit: '%',
        hint: rows.every((row) => row.work === null)
          ? UNTOLD
          : `機能と直しの ${work.length} 本のうち`,
      },
      {
        type: 'stat',
        label: 'AI が関わった PR',
        value: share(done.map((row) => row.ai)).value,
        unit: '%',
        hint: 'コミットに AI の名前があるか、ボットが出した PR。使われ方で、良し悪しではない',
      },
      {
        type: 'stat',
        label: 'PR 1 本あたりの CI 落ち',
        value: mean(numbers(done.map((row) => row.ciFails))),
        unit: '回',
        hint: '入るまでに差し戻された回数の目安',
      },
      {
        type: 'stat',
        label: 'PR 1 本あたりのコメント',
        value: mean(done.map((row) => row.comments)),
        unit: '件',
        hint: '会話とレビューのコメント。ボットの分も入る',
      },
      {
        type: 'table',
        title: '観点ごとの通り方',
        head: ['観点', '閉じた PR', 'マージされた割合（%）', '一発で通った割合（%）'],
        rows: byViewpoint(rows).map((v) => [v.name, v.closed, v.mergedPct, v.pass.value]),
      },
    ];
  },
  overview: (all) => [
    perRepo(
      '全期間',
      ['閉じた PR', 'マージされた割合（%）', '一発で通った割合（%）', 'AI が関わった割合（%）'],
      all,
      (data) => {
        const rows = data.flat();
        return [
          rows.length,
          [percent(merged(rows).length, rows.length), rows.length],
          counted(passed(rows)),
          counted(share(merged(rows).map((row) => row.ai))),
        ];
      },
    ),
  ],
  findings(rows, { period }) {
    const side = (span: Span) => passed(rows.filter((row) => inside(row.merged, span)));
    const found: Finding[] = changes(
      [
        {
          label: '一発で通った PR の割合',
          kind: 'percent',
          unit: '%',
          better: 'up',
          last: side(period.last),
          prev: side(period.prev),
        },
      ],
      period.label,
    );
    // 全体よりはっきり低い観点を、1 つだけ取り上げる
    const all = passed(rows).value;
    const low = byViewpoint(rows)
      .filter((v) => v.pass.count >= ENOUGH && v.pass.value !== null)
      .toSorted((a, b) => (a.pass.value ?? 0) - (b.pass.value ?? 0))[0];
    if (all !== null && low !== undefined && all - (low.pass.value ?? 0) >= 15)
      found.push({
        tone: 'neutral',
        text: `一発で通った割合は、「${low.name}」の PR で低い。${low.pass.value}%（${low.pass.count} 本）で、全体は ${all}%（全期間）。`,
      });
    return found;
  },
});
