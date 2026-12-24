/** 画面の形。設定ファイル（view.json）と、画面の上で変えたものは、どちらもこれ。 */
import { LIMITS, type Limits } from '../../src/findings.ts';
import { METRICS, type MetricId } from './metrics.ts';

export const WINDOWS = [6, 12, 24, 36] as const;
export type PanelId = `${MetricId}` | `${MetricId}:chart` | 'changes' | 'falls' | 'viewpoints';
export type PanelPlace = { id: PanelId; width?: number; height?: number };
export type View = {
  /** 「直近」の長さ（時間）。同じ長さの、その前と比べる */
  hours: number;
  limits: Limits;
  /** 越えたら（下回ったら）印を付ける数字 */
  goals: Partial<Record<MetricId, number>>;
  panels: PanelPlace[];
};

const metricIds = METRICS.map(({ id }) => id);
export const PANEL_IDS: readonly PanelId[] = [
  'changes',
  ...metricIds,
  ...metricIds.map((id) => `${id}:chart` as const),
  'falls',
  'viewpoints',
];

const record = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

/** 書いてあるものを確かめる。間違いは、どこがどう違うかを文にして投げる */
export function readView(input: unknown): View {
  if (typeof input !== 'object' || input === null || Array.isArray(input))
    throw new Error('{ } で囲んだ JSON にする');
  const given = record(input);
  const unknown = Object.keys(given).find((k) => !['hours', 'limits', 'goals', 'panels'].includes(k));
  if (unknown !== undefined) throw new Error(`「${unknown}」という設定は無い`);
  const amount = (value: unknown, name: string, min: number, max: number): number => {
    if (typeof value !== 'number' || !(value >= min && value <= max))
      throw new Error(`${name} は ${min} から ${max} までの数字にする`);
    return value;
  };
  const hours = given['hours'] ?? 24;
  if (!WINDOWS.some((w) => w === hours)) throw new Error(`hours は ${WINDOWS.join('、')} のどれかにする`);
  const limits = { ...LIMITS, ...record(given['limits']) };
  const goals: View['goals'] = {};
  for (const [id, value] of Object.entries(record(given['goals']))) {
    const known = metricIds.find((m) => m === id);
    if (known === undefined) throw new Error(`goals の「${id}」という数字は無い`);
    goals[known] = amount(value, `goals の ${id}`, 0, 1_000_000);
  }
  const panels = given['panels'] ?? [];
  if (!Array.isArray(panels)) throw new Error('panels は [ ] で囲んだ一覧にする');
  const seen = new Set<string>();
  return {
    hours: hours as number,
    limits: {
      points: amount(limits.points, 'limits の points', 1, 100),
      ratio: amount(limits.ratio, 'limits の ratio', 1.05, 10),
      count: amount(limits.count, 'limits の count', 1, 1000),
    },
    goals,
    panels: panels.map((panel: unknown) => {
      const { id, width, height } = record(typeof panel === 'string' ? { id: panel } : panel);
      const known = PANEL_IDS.find((p) => p === id);
      if (known === undefined) throw new Error(`panels の「${String(id)}」というパネルは無い`);
      if (seen.has(known)) throw new Error(`panels に「${known}」が 2 つある`);
      seen.add(known);
      return {
        id: known,
        ...(width === undefined ? {} : { width: amount(width, `${known} の width`, 1, 4) }),
        ...(height === undefined ? {} : { height: amount(height, `${known} の height`, 1, 4) }),
      };
    }),
  };
}

export const PRESETS: readonly { id: string; title: string; view: Partial<View> }[] = [
  {
    id: 'speed',
    title: '速さを見る',
    view: {
      goals: { ciTime: 5, wait: 30 },
      panels: [
        { id: 'ciTime' },
        { id: 'wait' },
        { id: 'ciTime:chart', width: 2 },
        { id: 'wait:chart', width: 2 },
        { id: 'lead' },
        { id: 'lines' },
      ],
    },
  },
  {
    id: 'quality',
    title: '通り方を見る',
    view: {
      goals: { firstPass: 80, mainFail: 5 },
      panels: [
        { id: 'firstPass' },
        { id: 'mainFail' },
        { id: 'firstPass:chart', width: 2 },
        { id: 'falls', width: 2 },
        { id: 'viewpoints', width: 2 },
      ],
    },
  },
];
