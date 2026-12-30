/** AI の作業の時間・モデル・ツール。記録（AI-Work の行）の読み書きは src/data/aiWork.ts、測るのは src/record.ts。 */
import { ComponentIcon, SparklesIcon } from '@najimu/icons/preact';

import { type AiWork, parseWork } from '../data/aiWork.ts';
import type { Pull } from '../github/pulls.ts';
import type { Repo } from '../github/repo.ts';
import { median, percent, round1, sum } from '../math.ts';
import type { Period } from '../period.ts';
import type { Panel, Plugin } from '../plugin.ts';
import { stamp } from '../time.ts';
import { lines, mid, passes, perRepo } from './shared.ts';
import { ship } from './shipped.ts';

const TOOL_NAMES: Record<string, string> = {
  'claude-code': 'Claude Code',
  codex: 'Codex',
  copilot: 'Copilot',
  cursor: 'Cursor',
  devin: 'Devin',
};
const toolName = (id: string): string => TOOL_NAMES[id.toLowerCase()] ?? id;

/** ツールが自分で残す署名。モデルの名前だけでは決めない（Claude のモデルは、ほかのツールでも動く） */
const SIGNATURES: readonly (readonly [RegExp, string])[] = [
  [
    /^Claude-Session: |Generated with \[Claude Code\]|^Co-authored-by: Claude\b.*<noreply@anthropic\.com>/imu,
    'Claude Code',
  ],
  [/^Co-authored-by: .*(?:\bCodex\b|<[^>]*@openai\.com>)/imu, 'Codex'],
  [/^Co-authored-by: .*\bCopilot\b/imu, 'Copilot'],
  [/^Co-authored-by: .*(?:\bCursor\b|<cursoragent@cursor\.com>)/imu, 'Cursor'],
];
const BRANCHES: readonly (readonly [RegExp, string])[] = [
  [/^claude\//u, 'Claude Code'],
  [/^codex\//u, 'Codex'],
  [/^copilot\//u, 'Copilot'],
  [/^cursor\//u, 'Cursor'],
  [/^devin\//u, 'Devin'],
];

/** 決め手。上ほど確か */
const EVIDENCE = ['記録', '署名', 'ラベル', 'ブランチ名だけ'] as const;
export type Origin = {
  tools: string[];
  models: string[];
  evidence: (typeof EVIDENCE)[number] | null;
};

type LabelMap = Readonly<Record<string, string>>;
export type AiLabels = { tools?: LabelMap; models?: LabelMap };

const unique = (values: readonly string[]): string[] => [...new Set(values)].toSorted();
const picked = (labels: readonly string[], map: LabelMap = {}): string[] =>
  unique(labels.flatMap((label) => map[label] ?? []));

/** 「claude-opus-5-6」も「Claude Opus 5.6」も、同じ名前にする */
export function modelName(raw: string): string {
  const id = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?(?:\[.*\])?$/u.exec(raw);
  if (id === null) return raw;
  const [, family = '', major, minor] = id;
  const version = minor === undefined ? major : `${major}.${minor}`;
  return `Claude ${family[0]?.toUpperCase()}${family.slice(1)} ${version}`;
}

/** 既定ブランチを取りこんだコミットは、ほかの PR の作業なので見ない */
const texts = (pr: Pull): string[] => pr.commits.filter((c) => !c.merge).map((c) => c.message);

/** 記録は、取りこみのコミットに付いたものも読む（衝突を直した時間が入る）。コミットに無ければ、本文を見る */
export function worksOf(pr: Pull): AiWork[] {
  const inCommits = pr.commits.flatMap(({ message }) => parseWork(message));
  return inCommits.length > 0 ? inCommits : parseWork(pr.body);
}

export function originOf(pr: Pull, labels: AiLabels = {}): Origin {
  const works = worksOf(pr);
  const signed = [...texts(pr), pr.body].join('\n');
  const coauthors = [...signed.matchAll(/^co-authored-by:\s*([^<\n]*?\d[^<\n]*?)\s*</gimu)].map(
    ([, name = '']) => name,
  );
  const recorded = unique(works.flatMap(({ model }) => (model === null ? [] : modelName(model))));
  const named = unique(coauthors.filter((name) => /claude|gpt|gemini|codex/iu.test(name)));
  const models =
    [recorded, named, picked(pr.labels, labels.models)].find((m) => m.length > 0) ?? [];

  const byRecord = unique(works.map(({ tool }) => toolName(tool)));
  const bySign = unique(
    SIGNATURES.flatMap(([pattern, tool]) => (pattern.test(signed) ? tool : [])),
  );
  const byLabel = picked(pr.labels, labels.tools);
  const byBranch = BRANCHES.flatMap(([pattern, tool]) => (pattern.test(pr.branch) ? tool : []));
  const found = [byRecord, bySign, byLabel, byBranch];
  const index = found.findIndex((tools) => tools.length > 0);
  return { tools: found[index] ?? [], models, evidence: EVIDENCE[index] ?? null };
}

/** 測った秒の合計。1 つも測れていなければ null。推定では埋めない */
export function secondsOf(works: readonly AiWork[]): number | null {
  const known = works.flatMap(({ seconds }) => (seconds === null ? [] : [seconds]));
  return known.length === 0 ? null : sum(known);
}

const UNKNOWN = '不明';
const label = (names: readonly string[], several: string): string =>
  names.length > 1 ? several : (names[0] ?? UNKNOWN);

type Row = {
  tool: string;
  evidence: Origin['evidence'];
  model: string;
  weight: string;
  day: string;
  lines: number;
  seconds: number | null;
  passed: boolean | null;
};
type Rate = { value: number | null; count: number };
const rate = (rows: readonly Row[]): Rate => {
  const judged = rows.filter((row) => row.passed !== null);
  return {
    value: percent(judged.filter((row) => row.passed === true).length, judged.length),
    count: judged.length,
  };
};
const shown = ({ value, count }: Rate): string | null =>
  value === null ? null : `${value}%（${count}）`;
/**
 * 同じ日・同じ重さの PR の中で、ほかのモデルとの差を見る。
 * モデルは時期で入れ替わり、任される仕事の大きさも違うので、全体の割合をそのまま比べると、時期と仕事の差が混ざる。
 */
export function fairGap(
  rows: readonly Row[],
  model: string,
): { gap: number; error: number } | null {
  const judged = rows.filter((row) => row.passed !== null);
  const share = (list: readonly Row[]): number =>
    list.filter((row) => row.passed === true).length / list.length;
  const groups = [...Map.groupBy(judged, (row) => `${row.day} ${row.weight}`).values()];
  const gaps = groups.flatMap((group) => {
    const mine = group.filter((row) => row.model === model);
    const others = group.filter((row) => row.model !== model);
    if (mine.length === 0 || others.length === 0) return [];
    // 片方が 1 本しか無い組に引きずられないように、両方の本数がそろっている組を重くする
    const own = 1 / (1 / mine.length + 1 / others.length);
    return [{ diff: (share(mine) - share(others)) * own, own }];
  });
  const diff = sum(gaps.map((gap) => gap.diff));
  const weight = sum(gaps.map(({ own }) => own));
  if (weight === 0) return null;
  const p = share(judged);
  return { gap: (diff / weight) * 100, error: 2 * Math.sqrt((p * (1 - p)) / weight) * 100 };
}

/** 偶然でもこのくらいは動く、という幅（95% くらい）より小さい差は、差と言わない */
function gapText(found: ReturnType<typeof fairGap>): string {
  if (found === null) return '比べる相手が無い';
  const [gap, error] = [Math.round(found.gap), Math.round(found.error)];
  const text = `${gap > 0 ? '+' : ''}${gap} ±${error} ポイント`;
  return Math.abs(found.gap) <= found.error ? `差があるとは言えない（${text}）` : text;
}

async function rowsOf(repo: Repo, period: Period, labels: AiLabels): Promise<Row[]> {
  const pass = await passes(repo);
  const pulls = await repo.pulls();
  return pulls.flatMap((pr) => {
    if (pr.state === 'closed') return [];
    const origin = originOf(pr, labels);
    return [
      {
        tool: label(origin.tools, '複数のツール'),
        evidence: origin.evidence,
        model: label(origin.models, '複数のモデル'),
        weight: pr.weight,
        day: stamp(pr.created, period.tz).slice(0, 10),
        lines: lines(pr),
        seconds: secondsOf(worksOf(pr)),
        passed: pr.merged === null ? null : (pass.get(pr.number) ?? null),
      },
    ];
  });
}

const minutesOf = (rows: readonly Row[]): number[] =>
  rows.flatMap((row) => (row.seconds === null ? [] : [row.seconds / 60]));
const groups = (rows: readonly Row[], key: 'tool' | 'model'): [string, Row[]][] =>
  [...Map.groupBy(rows, (row) => row[key])].toSorted((a, b) => b[1].length - a[1].length);

export const aiWork = (labels: AiLabels = {}): Plugin<Row[]> =>
  ship<Row[]>({
    name: 'ai-work',
    title: 'AI の作業',
    icon: SparklesIcon,
    group: '人と AI',
    follows: 'all',
    lead: '時間は、測って記録したものだけ。記録の無い PR を、コミットの間隔からの推定で埋めることはしない。',
    collect: ({ repo, period }) => rowsOf(repo, period, labels),
    panels(rows) {
      // AI を使った跡が 1 つも無ければ、節ごと出さない
      if (rows.every(({ evidence }) => evidence === null)) return [];
      const timed = minutesOf(rows);
      const panels: Panel[] = [
        {
          type: 'stat',
          label: '時間の記録がある PR',
          value: timed.length,
          unit: '本',
          hint: `開いているものと入ったもの ${rows.length} 本のうち${timed.length === 0 ? '。記録の付け方は、sodatsu の README の「AI の作業時間を記録する」' : ''}`,
        },
      ];
      if (timed.length > 0)
        panels.push({
          type: 'stat',
          label: 'AI が動いていた時間',
          value: round1(median(timed)),
          unit: '分',
          hint: `PR 1 本の中央値。記録のある ${timed.length} 本。合わせて ${round1(sum(timed))} 分`,
          headline: true,
        });
      panels.push({
        type: 'table',
        title: 'ツールごと（どこから分かったか）',
        head: ['ツール', 'PR', ...EVIDENCE],
        rows: groups(rows, 'tool').map(([tool, mine]) => [
          tool,
          mine.length,
          ...EVIDENCE.map((e) => mine.filter((row) => row.evidence === e).length),
        ]),
      });
      return panels;
    },
    overview: (all) => {
      if (all.every(({ data }) => data.every(({ evidence }) => evidence === null))) return [];
      return [
        perRepo(
          '全期間',
          [
            'AI を使った跡がある PR（%）',
            '時間の記録がある PR',
            'AI が動いていた時間（分、中央値）',
          ],
          all,
          (data) => {
            const rows = data.flat();
            const timed = minutesOf(rows);
            return [
              [
                percent(rows.filter(({ evidence }) => evidence !== null).length, rows.length),
                rows.length,
              ],
              timed.length,
              [round1(median(timed)), timed.length],
            ];
          },
        ),
      ];
    },
  });

export const aiModels = (labels: AiLabels = {}): Plugin<Row[]> =>
  ship<Row[]>({
    name: 'ai-models',
    title: 'AI のモデルごと',
    icon: ComponentIcon,
    group: '人と AI',
    follows: 'all',
    lead: 'モデルの良し悪しの表ではない。使った時期も、任せた仕事も違う。',
    collect: ({ repo, period }) => rowsOf(repo, period, labels),
    panels(rows) {
      if (rows.every(({ model }) => model === UNKNOWN)) return [];
      return [
        {
          type: 'table',
          title: 'モデルごと',
          head: [
            'モデル',
            'PR',
            '行の中央値',
            '時間の中央値（分）',
            '一発で通った',
            '同じ日・同じ重さの中での差',
          ],
          rows: groups(rows, 'model').map(([model, mine]) => [
            model,
            mine.length,
            mid(mine.map((row) => row.lines)),
            round1(median(minutesOf(mine))),
            shown(rate(mine)),
            gapText(fairGap(rows, model)),
          ]),
        },
        {
          type: 'text',
          text: '「一発で通った」の割合を、そのまま比べない。右端は、同じ日・同じ重さの、ほかのモデルの PR との差と、偶然でも動く幅。同じ日の中の時間帯や混み具合、仕事の難しさまではそろえていないので、差があっても、モデルのせいとは言えない。括弧は、割合を出した PR の本数。',
        },
      ];
    },
  });
