/** 一発で通らなかった PR は、どこで落ちて、何をして通ったか。 */
import { definePlugin, type Job, median, percent, type Pull, type Run } from '../../src/index.ts';
import { categoryOf } from '../../src/rules.ts';
import { mergedOf, mid, passes, runsOf } from './shared.ts';

const FIXES = {
  rerun: 'やり直しただけ（コードは同じ）',
  main: '既定ブランチを取りこんだだけ',
  tests: 'テストだけを直した',
  code: '製品コードも直した',
  other: 'ほかを直した（設定やドキュメント）',
  never: 'その PR では通っていない',
} as const;
type Fix = keyof typeof FIXES;
type Fall = { step: string; fix: Fix; minutes: number | null };
type Data = {
  falls: Fall[];
  /** 標準の数え方で一発だった PR と、そのうち、やり直しで通っていたもの */
  passed: number;
  judged: number;
  hidden: number;
};

const PRODUCT = '製品コード';
const TESTS = 'テスト・計測';

async function fixOf(
  pr: Pull,
  run: Run,
  later: readonly Run[],
  files: (sha: string) => Promise<string[]>,
): Promise<{ fix: Fix; until: number | null }> {
  // やり直した回は、最後の結果だけが残る
  if (run.attempt > 1 && run.conclusion === 'success') return { fix: 'rerun', until: null };
  const next = later.find((r) => r.start > run.start && r.conclusion === 'success');
  if (next === undefined) return { fix: 'never', until: null };
  const until = next.end;
  const [from, to] = [run, next].map((r) => pr.commits.findIndex(({ sha }) => sha === r.sha)) as [number, number];
  const between = pr.commits.slice(from + 1, to + 1);
  if (between.length === 0) return { fix: 'rerun', until };
  const own = between.filter(({ merge }) => !merge);
  if (own.length === 0) return { fix: 'main', until };
  const touched = new Set((await Promise.all(own.map(({ sha }) => files(sha)))).flat());
  if (touched.has(PRODUCT)) return { fix: 'code', until };
  return { fix: touched.has(TESTS) ? 'tests' : 'other', until };
}

export const firstPassWhy = definePlugin<Data>({
  name: 'lab-first-pass',
  title: '一発で通らなかった訳（試作）',
  lead: 'PR の CI が落ちた回ごとに、最初に落ちた手順と、次に通るまでに変えたものを見る。',
  async collect({ repo }) {
    const files = async (sha: string): Promise<string[]> => {
      const got = (await repo.api(`commits/${sha}`)) as { files?: { filename: string }[] };
      return (got.files ?? []).map(({ filename }) => categoryOf(filename, repo.categories));
    };
    /** 1 回目の結果。やり直していなければ、その回のもの */
    const firstTry = async (run: Run): Promise<{ failed: boolean; steps: Pick<Job, 'failedStep'>[] }> => {
      if (run.attempt === 1) return { failed: run.conclusion === 'failure', steps: (await repo.jobs([run]))[0] ?? [] };
      const at = `actions/runs/${run.id}/attempts/1`;
      const first = (await repo.api(at)) as { conclusion: string };
      const { jobs } = (await repo.api(`${at}/jobs?per_page=100`)) as {
        jobs: { steps?: { name: string; conclusion: string | null }[] }[];
      };
      const steps = jobs.map(({ steps: all = [] }) => ({
        failedStep: all.find(({ conclusion }) => conclusion === 'failure')?.name ?? null,
      }));
      return { failed: first.conclusion === 'failure', steps };
    };

    const runs = await repo.pullRuns();
    const pass = await passes(repo);
    const falls: Fall[] = [];
    const hidden = new Set<number>();
    const pulls = await repo.pulls();
    for (const pr of pulls) {
      const mine = runsOf(pr, runs);
      for (const run of mine) {
        if (run.attempt === 1 && run.conclusion !== 'failure') continue;
        const { failed, steps } = await firstTry(run);
        if (!failed) continue;
        const { fix, until } = await fixOf(pr, run, mine, files);
        const step = steps.find(({ failedStep }) => failedStep !== null)?.failedStep ?? '手順が分からない';
        falls.push({ step, fix, minutes: until === null ? null : (until - run.end) / 60_000 });
        if (pr.merged !== null && pass.get(pr.number) === true) hidden.add(pr.number);
      }
    }
    const judged = mergedOf(pulls).flatMap((pr) => pass.get(pr.number) ?? []);
    return { falls, passed: judged.filter(Boolean).length, judged: judged.length, hidden: hidden.size };
  },
  panels({ falls, passed, judged, hidden }) {
    if (falls.length === 0) return [];
    const by = (fix: Fix): Fall[] => falls.filter((fall) => fall.fix === fix);
    const steps = [...Map.groupBy(falls, ({ step }) => step)].toSorted((a, b) => b[1].length - a[1].length);
    const known = Object.keys(FIXES) as Fix[];
    return [
      { type: 'stat', label: '落ちた回', value: falls.length, unit: '回', hint: 'PR の CI の、1 回目の結果で数える' },
      {
        type: 'stat',
        label: 'コードを変えずに通った',
        value: percent(by('rerun').length + by('main').length, falls.length),
        unit: '%',
        hint: `やり直しただけ ${by('rerun').length} 回、既定ブランチを取りこんだだけ ${by('main').length} 回`,
      },
      {
        type: 'stat',
        label: 'やり直しを数えた一発の割合',
        value: percent(passed - hidden, judged),
        unit: '%',
        hint: `標準の数え方では ${percent(passed, judged) ?? '—'}%。GitHub の一覧には最後の結果しか残らないので、やり直して通った ${hidden} 本が一発に見えている`,
      },
      {
        type: 'table',
        title: '何をして通ったか',
        head: ['したこと', '回', '割合（%）', '通るまで（分、中央値）'],
        rows: known.map((fix) => [
          FIXES[fix],
          by(fix).length,
          percent(by(fix).length, falls.length),
          mid(by(fix).flatMap(({ minutes }) => minutes ?? [])),
        ]),
      },
      {
        type: 'table',
        title: 'どの手順で落ちたか（多い順に 8 つ）',
        head: ['手順', '回', '割合（%）', 'コードを変えずに通った', '通るまで（分、中央値）'],
        rows: steps.slice(0, 8).map(([step, own]) => [
          step,
          own.length,
          percent(own.length, falls.length),
          own.filter(({ fix }) => fix === 'rerun' || fix === 'main').length,
          mid(own.flatMap(({ minutes }) => minutes ?? [])),
        ]),
      },
    ];
  },
  findings({ falls }) {
    const [top] = [...Map.groupBy(falls, ({ step }) => step)].toSorted((a, b) => b[1].length - a[1].length);
    if (top === undefined || falls.length < 20) return [];
    const share = percent(top[1].length, falls.length) ?? 0;
    const wait = median(top[1].flatMap(({ minutes }) => minutes ?? []));
    return share < 40
      ? []
      : [
          {
            tone: 'neutral',
            text: `PR の CI が落ちた ${falls.length} 回のうち ${share}% は、「${top[0]}」で落ちている${wait === null ? '' : `。次に通るまでの中央値は ${Math.round(wait)} 分`}（全期間）。`,
          },
        ];
  },
});
