/** CI が落ちた訳を、ログの要点から分ける。ログの行が出るので、内側向けのレポートだけに出す。 */
import { FileTextIcon } from '@najimu/icons/preact';

import type { FailureData } from '../data/types.ts';
import { keysOf } from '../keys.ts';
import { percent } from '../math.ts';
import { inside, type Period } from '../period.ts';
import { definePlugin, type Panel } from '../plugin.ts';
import { asOf, dayHour, perRepo, runUrl } from './shared.ts';

/** 表に並べる数 */
const [TOP, RECENT] = [10, 20];
/** 表に書く行の数 */
const SHOWN = 3;

const CAUSES = {
  test: 'テストが落ちた',
  types: '型やビルド',
  format: '整形や lint',
  deps: '依存関係を入れられない',
  access: '権限や鍵',
  memory: 'メモリーやディスクが足りない',
  timeout: '時間切れ',
  network: '通信やほかのサービス',
  other: '分からない',
} as const;
export type Cause = keyof typeof CAUSES;
const KINDS = keysOf(CAUSES);

/** ログの行で決める。上から順に当てる。ほかの訳でも出る言葉（timeout など）は、決まった言い回しだけを見る */
const SAID: readonly (readonly [Cause, RegExp])[] = [
  ['memory', /no space left|ENOSPC|out of memory|heap limit|\bOOM\b|exit code 137/iu],
  ['timeout', /exceeded the maximum execution time/iu],
  [
    'test',
    /^\s*(?:\(fail\)|FAIL\b|--- FAIL|not ok\b|✗|✘|✖|×)|AssertionError|\bexpect\(|\b[1-9]\d* tests? failed\b|^\s*[1-9]\d* failed\b|test timeout/imu,
  ],
  [
    'network',
    /ENOTFOUND|ECONN(?:RESET|REFUSED)|ETIMEDOUT|EAI_AGAIN|could not resolve host|connection (?:reset|refused|timed out)|rate limit|\b(?:429|50[234])\b.*(?:error|gateway|unavailable|too many)|(?:bad gateway|service unavailable|gateway time-?out)/iu,
  ],
  [
    'access',
    /bad credentials|permission denied|not accessible by integration|unauthori[sz]ed|\bforbidden\b|\b40[13]\b/iu,
  ],
  [
    'deps',
    /npm (?:ERR!|error)|ERESOLVE|lockfile|frozen|no matching (?:version|distribution)|unable to resolve dependency/iu,
  ],
  [
    'format',
    /eslint|oxlint|prettier|stylelint|markdownlint|clippy|rustfmt|\bruff\b|format issues|--check\b/iu,
  ],
  [
    'types',
    /error TS\d+|error\[E\d+\]|SyntaxError|cannot find module|could not resolve|build failed|compil/iu,
  ],
];
/** 行で決まらないときは、手順とジョブの名前で決める */
const NAMED: readonly (readonly [Cause, RegExp])[] = [
  ['format', /lint|format|fmt|整形/iu],
  ['types', /type|tsc|build|compile|型|ビルド/iu],
  ['test', /test|試験|テスト|e2e|spec/iu],
  ['deps', /install|setup|依存/iu],
];
const hit = (rules: typeof SAID, text: string): Cause | undefined =>
  rules.find(([, pattern]) => pattern.test(text))?.[0];
export const causeOf = ({
  lines,
  step,
  job,
  timedOut,
}: Pick<FailureData, 'lines' | 'step' | 'job' | 'timedOut'>): Cause => {
  if (timedOut) return 'timeout';
  return hit(SAID, (lines ?? []).join('\n')) ?? hit(NAMED, step ?? job) ?? 'other';
};

/** 番号や時間だけが違う行を、同じ訳とみなす */
export const sameAs = (line: string): string =>
  line
    .replaceAll(/\b[\da-f]{7,}\b/giu, '#')
    .replaceAll(/\d+(?:\.\d+)?/gu, '#')
    .toLowerCase();

type Row = {
  run: number;
  workflow: string;
  job: string;
  step: string | null;
  at: number;
  branch: string;
  main: boolean;
  where: string;
  cause: Cause;
  lines: string[];
  read: boolean;
};
type Data = { rows: Row[]; now: number };

const share = (rows: readonly Row[], cause: Cause): number | null =>
  percent(rows.filter((row) => row.cause === cause).length, rows.length);
/** 訳の分かったもの。分からないものが多いのに、それも入れた割合だけを見せない */
const known = (rows: readonly Row[]): Row[] => rows.filter(({ cause }) => cause !== 'other');
const topOf = (rows: readonly Row[]): Cause | null =>
  KINDS.filter((cause) => cause !== 'other' && rows.some((row) => row.cause === cause)).toSorted(
    (a, b) => (share(rows, b) ?? 0) - (share(rows, a) ?? 0),
  )[0] ?? null;

function causesTable(rows: readonly Row[]): Panel {
  return {
    type: 'table',
    title: `落ちた訳（新しい方から ${rows.length} 回）`,
    head: ['訳', '回', '割合（%）', 'うち既定ブランチ'],
    rows: KINDS.map((cause) => ({ cause, own: rows.filter((row) => row.cause === cause) }))
      .filter(({ own }) => own.length > 0)
      .toSorted((a, b) => b.own.length - a.own.length)
      .map(({ cause, own }) => [
        CAUSES[cause],
        own.length,
        share(rows, cause),
        own.filter(({ main }) => main).length,
      ]),
  };
}
/** 違うブランチでも同じ行で落ちるなら、変えたコードのせいではなさそう */
function repeated(rows: readonly Row[], period: Period): Panel[] {
  const groups = [
    ...Map.groupBy(
      rows.filter(({ lines }) => lines.length > 0),
      ({ lines: [line = ''] }) => sameAs(line),
    ).values(),
  ]
    .filter((own) => new Set(own.map(({ branch }) => branch)).size > 1)
    .toSorted((a, b) => b.length - a.length);
  if (groups.length === 0) return [];
  return [
    {
      type: 'table',
      title: '違うブランチで、くり返し出る失敗',
      head: ['ログの行', '回', 'ブランチ', '最後に出た'],
      rows: groups
        .slice(0, TOP)
        .map((own) => [
          own[0]?.lines[0] ?? '',
          own.length,
          new Set(own.map(({ branch }) => branch)).size,
          dayHour(Math.max(...own.map(({ at }) => at)), period),
        ]),
    },
  ];
}

export const ciLogs = definePlugin<Data>({
  name: 'ci-logs',
  title: 'CI が落ちた訳',
  icon: FileTextIcon,
  group: '稼働',
  follows: 'all',
  internal: true,
  lead: 'ログから拾った行で分けた目安。鍵や個人の情報らしいものは伏せているが、伏せきれないこともあるので、公開のレポートには出ない。',
  async collect({ repo, period }) {
    const all = await repo.data.failures(repo.options.ci);
    return {
      now: period.now,
      rows: all.map((one) => ({
        run: one.run,
        workflow: one.workflow,
        job: one.job,
        step: one.step,
        at: one.at,
        branch: one.branch,
        main: one.branch === repo.branch && !one.event.startsWith('pull_request'),
        where: [one.workflow, one.job, one.step].filter((name) => name !== null).join(' / '),
        cause: causeOf(one),
        lines: (one.lines ?? []).slice(0, SHOWN),
        read: one.lines !== null,
      })),
    };
  },
  panels({ rows, now }, { period }) {
    if (rows.length === 0) return [];
    const top = topOf(rows);
    const unread = rows.filter(({ read }) => !read).length;
    const latest = rows.filter(({ at }) => inside(at, period.last));
    return [
      {
        type: 'stat',
        label: 'いちばん多い訳',
        value: top === null ? '分からない' : CAUSES[top],
        hint:
          top === null
            ? 'どのログからも決められなかった'
            : `訳の分かった ${known(rows).length} 回のうち ${share(known(rows), top)}%。調べたのは、新しい方から ${rows.length} 回`,
      },
      {
        type: 'stat',
        label: `直近${period.label}に落ちた回`,
        value: latest.length,
        unit: '回',
        hint: `${asOf(now, period.tz)}${unread === 0 ? '' : `。ログを読めなかった ${unread} 回は、手順の名前だけで分けた`}`,
      },
      causesTable(rows),
      ...repeated(rows, period),
      {
        type: 'table',
        title: `落ちたログの要点（新しい方から ${Math.min(rows.length, RECENT)} 回）`,
        head: ['ワークフロー / ジョブ / 手順', '訳', 'ログの行', 'ブランチ', 'いつ'],
        rows: rows
          .slice(0, RECENT)
          .map(({ where, cause, lines, read, branch, at }) => [
            where,
            CAUSES[cause],
            lines.join('\n') || (read ? null : '読めない'),
            branch,
            dayHour(at, period),
          ]),
      },
    ];
  },
  tables: ({ rows }, { repo }) => [
    {
      id: 'ci-failures',
      title: 'CI が落ちた訳',
      about: '落ちた回が 1 行。新しい方から 60 回まで。訳は、ログから拾った行で分けた目安。',
      time: 'at',
      link: 'url',
      columns: [
        { id: 'workflow', title: 'ワークフロー', type: 'text' },
        { id: 'job', title: 'ジョブ', type: 'text' },
        { id: 'step', title: '手順', type: 'text' },
        { id: 'cause', title: '訳', type: 'text' },
        { id: 'line', title: 'ログの行', type: 'text' },
        { id: 'branch', title: 'ブランチ', type: 'text' },
        { id: 'main', title: '既定ブランチ', type: 'flag' },
        { id: 'at', title: '落ちた時刻', type: 'time' },
        { id: 'url', title: 'URL', type: 'text' },
      ],
      rows: rows.map((row) => [
        row.workflow,
        row.job,
        row.step,
        CAUSES[row.cause],
        row.lines[0] ?? null,
        row.branch,
        row.main,
        row.at,
        runUrl(repo.name, row.run),
      ]),
    },
  ],
  overview: (all) => {
    if (all.every(({ data }) => data.rows.length === 0)) return [];
    return [
      perRepo(
        '新しい方から 60 回まで',
        ['落ちた回', '訳の分かった回', 'いちばん多い訳', '割合（%）'],
        all,
        (data) => {
          const rows = data.flatMap((one) => one.rows);
          const top = topOf(rows);
          return [
            rows.length,
            known(rows).length,
            top === null ? null : CAUSES[top],
            [top === null ? null : share(known(rows), top), known(rows).length],
          ];
        },
      ),
    ];
  },
});
