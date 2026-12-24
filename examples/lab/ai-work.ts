/**
 * AI の作業の記録。コミットの末尾に 1 行ずつ書いてあるものを読む。書くのは record-ai-work.ts。
 *
 *   AI-Work: tool=claude-code; model=claude-opus-5-6; active=754s
 *
 * - モデルごとに 1 行。同じコミットに何行あってもよく、PR の時間はその合計
 * - active は、そのツールが動いていた長さ（秒）。測れなければ書かない。0 と書かない
 * - 知らない項目は読み飛ばす
 */
import {
  definePlugin,
  type Panel,
  median,
  percent,
  type Plugin,
  type Pull,
  round1,
  sum,
} from '../../src/index.ts';

export type Work = { tool: string; model: string | null; seconds: number | null };

export function formatWork({ tool, model, seconds }: Work): string {
  return [
    `tool=${tool}`,
    ...(model === null ? [] : [`model=${model}`]),
    ...(seconds === null ? [] : [`active=${Math.round(seconds)}s`]),
  ].join('; ');
}

export function parseWork(text: string): Work[] {
  return [...text.matchAll(/^AI-Work:(.*)$/gim)].flatMap(([, line = '']) => {
    const fields = new Map(
      line.split(';').map((part) => {
        const [key = '', ...value] = part.split('=');
        return [key.trim().toLowerCase(), value.join('=').trim()] as const;
      }),
    );
    const tool = fields.get('tool') ?? '';
    if (tool === '') return [];
    const active = /^(\d+)s$/.exec(fields.get('active') ?? '')?.[1];
    return [
      { tool, model: fields.get('model') || null, seconds: active === undefined ? null : Number(active) },
    ];
  });
}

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
  [/^Claude-Session: |Generated with \[Claude Code\]|^Co-authored-by: Claude\b.*<noreply@anthropic\.com>/im, 'Claude Code'],
  [/^Co-authored-by: .*(?:\bCodex\b|<[^>]*@openai\.com>)/im, 'Codex'],
  [/^Co-authored-by: .*\bCopilot\b/im, 'Copilot'],
  [/^Co-authored-by: .*(?:\bCursor\b|<cursoragent@cursor\.com>)/im, 'Cursor'],
];
const BRANCHES: readonly (readonly [RegExp, string])[] = [
  [/^claude\//, 'Claude Code'],
  [/^codex\//, 'Codex'],
  [/^copilot\//, 'Copilot'],
  [/^cursor\//, 'Cursor'],
  [/^devin\//, 'Devin'],
];

/** 決め手。上ほど確か */
export const EVIDENCE = ['記録', '署名', 'ラベル', 'ブランチ名だけ'] as const;
export type Origin = { tools: string[]; models: string[]; evidence: (typeof EVIDENCE)[number] | null };

export type LabelMap = Readonly<Record<string, string>>;
export type AiLabels = { tools?: LabelMap; models?: LabelMap };

const unique = (values: readonly string[]): string[] => [...new Set(values)].toSorted();
const picked = (labels: readonly string[], map: LabelMap = {}): string[] =>
  unique(labels.flatMap((label) => map[label] ?? []));

/** 「claude-opus-5-6」も「Claude Opus 5.6」も、同じ名前にする */
export function modelName(raw: string): string {
  const id = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?(?:\[.*\])?$/.exec(raw);
  if (id === null) return raw;
  const [, family = '', major, minor] = id;
  const version = minor === undefined ? major : `${major}.${minor}`;
  return `Claude ${family[0]?.toUpperCase()}${family.slice(1)} ${version}`;
}

/** 既定ブランチを取りこんだコミットは、ほかの PR の作業なので見ない */
const texts = (pr: Pull): string[] => pr.commits.filter((c) => !c.merge).map((c) => c.message);

/** 記録は、取りこみのコミットに付いたものも読む（衝突を直した時間が入る）。コミットに無ければ、本文を見る */
export function worksOf(pr: Pull): Work[] {
  const inCommits = pr.commits.flatMap(({ message }) => parseWork(message));
  return inCommits.length > 0 ? inCommits : parseWork(pr.body);
}

export function originOf(pr: Pull, labels: AiLabels = {}): Origin {
  const works = worksOf(pr);
  const signed = [...texts(pr), pr.body].join('\n');
  const coauthors = [...signed.matchAll(/^co-authored-by:\s*([^<\n]*?\d[^<\n]*?)\s*</gim)].map(
    ([, name = '']) => name,
  );
  const recorded = unique(works.flatMap(({ model }) => (model === null ? [] : modelName(model))));
  const named = unique(coauthors.filter((name) => /claude|gpt|gemini|codex/i.test(name)));
  const models = [recorded, named, picked(pr.labels, labels.models)].find((m) => m.length > 0) ?? [];

  const byRecord = unique(works.map(({ tool }) => toolName(tool)));
  const bySign = unique(SIGNATURES.flatMap(([pattern, tool]) => (pattern.test(signed) ? tool : [])));
  const byLabel = picked(pr.labels, labels.tools);
  const byBranch = BRANCHES.flatMap(([pattern, tool]) => (pattern.test(pr.branch) ? tool : []));
  const found = [byRecord, bySign, byLabel, byBranch];
  const index = found.findIndex((tools) => tools.length > 0);
  return { tools: found[index] ?? [], models, evidence: EVIDENCE[index] ?? null };
}

/** 測った秒の合計。1 つも測れていなければ null。推定では埋めない */
export function secondsOf(works: readonly Work[]): number | null {
  const known = works.flatMap(({ seconds }) => (seconds === null ? [] : [seconds]));
  return known.length === 0 ? null : sum(known);
}

const UNKNOWN = '不明';
const label = (names: readonly string[], several: string): string =>
  names.length > 1 ? several : (names[0] ?? UNKNOWN);

type Row = {
  number: number;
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
  return { value: percent(judged.filter((row) => row.passed).length, judged.length), count: judged.length };
};
const shown = ({ value, count }: Rate): string | null => (value === null ? null : `${value}%（${count}）`);
const mid = (values: readonly number[]): number | null => {
  const m = median(values);
  return m === null ? null : Math.round(m);
};

/**
 * 同じ日・同じ重さの PR の中で、ほかのモデルとの差を見る。
 * モデルは時期で入れ替わり、任される仕事の大きさも違うので、全体の割合をそのまま比べると、時期と仕事の差が混ざる。
 */
export function fairGap(rows: readonly Row[], model: string): { gap: number; error: number } | null {
  let [diff, weight] = [0, 0];
  const judged = rows.filter((row) => row.passed !== null);
  const share = (list: readonly Row[]): number => list.filter((row) => row.passed).length / list.length;
  for (const group of Map.groupBy(judged, (row) => `${row.day} ${row.weight}`).values()) {
    const mine = group.filter((row) => row.model === model);
    const others = group.filter((row) => row.model !== model);
    if (mine.length === 0 || others.length === 0) continue;
    // 片方が 1 本しか無い組に引きずられないように、両方の本数がそろっている組を重くする
    const w = 1 / (1 / mine.length + 1 / others.length);
    diff += (share(mine) - share(others)) * w;
    weight += w;
  }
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

export const aiWork = (labels: AiLabels = {}): Plugin<Row[]> =>
  definePlugin<Row[]>({
    name: 'lab-ai-work',
    title: 'AI の作業（試作）',
    lead: '時間は、測って記録したものだけ。記録の無い PR を、コミットの間隔からの推定で埋めることはしない。',
    async collect({ repo, period }) {
      const checks = await repo.checks();
      return (await repo.pulls()).flatMap((pr) => {
        if (pr.state === 'closed') return [];
        const origin = originOf(pr, labels);
        const { fails = null, brokeMain = null } = checks.get(pr.number) ?? {};
        return [
          {
            number: pr.number,
            tool: label(origin.tools, '複数のツール'),
            evidence: origin.evidence,
            model: label(origin.models, '複数のモデル'),
            weight: pr.weight,
            day: new Date(pr.created + period.tz * 3_600_000).toISOString().slice(0, 10),
            lines: pr.netAdditions + pr.netDeletions,
            seconds: secondsOf(worksOf(pr)),
            passed: pr.merged === null || fails === null ? null : fails === 0 && brokeMain !== true,
          },
        ];
      });
    },
    panels(rows) {
      const timed = rows.flatMap((row) => (row.seconds === null ? [] : [row.seconds / 60]));
      const panels: Panel[] = [
        {
          type: 'stat',
          label: '時間の記録がある PR',
          value: timed.length,
          unit: '本',
          hint: `開いているものと入ったもの ${rows.length} 本のうち`,
        },
      ];
      if (timed.length > 0)
        panels.push({
          type: 'stat',
          label: 'AI が動いていた時間',
          value: round1(median(timed)),
          unit: '分',
          hint: `PR 1 本の中央値。記録のある ${timed.length} 本。合わせて ${round1(sum(timed))} 分`,
        });
      const groups = (key: 'tool' | 'model'): [string, Row[]][] =>
        [...Map.groupBy(rows, (row) => row[key])].toSorted((a, b) => b[1].length - a[1].length);
      panels.push(
        {
          type: 'table',
          title: 'ツールごと（どこから分かったか）',
          head: ['ツール', 'PR', ...EVIDENCE],
          rows: groups('tool').map(([tool, mine]) => [
            tool,
            mine.length,
            ...EVIDENCE.map((e) => mine.filter((row) => row.evidence === e).length),
          ]),
        },
        {
          type: 'table',
          title: 'モデルごと',
          head: ['モデル', 'PR', '行の中央値', '時間の中央値（分）', '一発で通った', '同じ日・同じ重さの中での差'],
          rows: groups('model').map(([model, mine]) => {
            const minutes = mine.flatMap((row) => (row.seconds === null ? [] : [row.seconds / 60]));
            return [
              model,
              mine.length,
              mid(mine.map((row) => row.lines)),
              round1(median(minutes)),
              shown(rate(mine)),
              gapText(fairGap(rows, model)),
            ];
          }),
        },
        {
          type: 'text',
          text: 'モデルの良し悪しの表ではない。使った時期も、任せた仕事も違う。括弧は、割合を出した PR の本数。右端は、同じ日・同じ重さの、ほかのモデルの PR との差と、偶然でも動く幅。同じ日の中の時間帯や混み具合までは、そろえていない。',
        },
      );
      return panels;
    },
  });
