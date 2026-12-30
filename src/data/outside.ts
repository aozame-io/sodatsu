/** GitHub の外にある課題と障害を、決まった形のファイルから読む。どの道具から来たかは知らない。 */
import { readFile } from 'node:fs/promises';

import { type Json, list, rec, str } from '../json.ts';
import type { Gap, IncidentData, TicketData } from './types.ts';

/** JSON Lines か、JSON の配列のファイルの場所 */
export type OutsideFiles = {
  tickets?: string;
  incidents?: string;
  /** sodatsu ping か、ほかの監視の道具が書いた、サイトの稼働確認の記録 */
  uptime?: string;
};

type Report = (kind: Gap['kind'], text: string) => void;

/** 日付だけか、UTC からのずれが付いた時刻。ずれが無いと、作る機械によって違う時刻になる */
const WHEN = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2}))?$/u;
/** 無いか null なら null、書いてあるのに読めなければ undefined */
function when(row: Json, key: string): number | null | undefined {
  const value = row[key] ?? null;
  if (value === null) return null;
  if (typeof value !== 'string' || !WHEN.test(value)) return undefined;
  const at = Date.parse(
    value.replace(/([+-]\d{2})(\d{2})$/u, (all, hour: string, minute: string) =>
      value.includes('T') ? `${hour}:${minute}` : all,
    ),
  );
  return Number.isNaN(at) ? undefined : at;
}
const idOf = (row: Json): string =>
  typeof row['id'] === 'number' ? String(row['id']) : str(row, 'id').trim();
/** 終わりが始まりより前のもの */
const reversed = (from: number | null, to: number | null): boolean =>
  from !== null && to !== null && to < from;

export function ticketOf(row: Json): TicketData | null {
  const id = idOf(row);
  const [createdAt, startedAt, closedAt] = [
    when(row, 'createdAt'),
    when(row, 'startedAt'),
    when(row, 'closedAt'),
  ];
  const states = list(row['states']).map((one) => ({
    name: str(one, 'name'),
    at: when(one, 'at'),
  }));
  if (
    id === '' ||
    createdAt === undefined ||
    createdAt === null ||
    startedAt === undefined ||
    closedAt === undefined
  )
    return null;
  if (reversed(createdAt, closedAt) || reversed(startedAt, closedAt)) return null;
  const known = states.flatMap(({ name, at }) =>
    name === '' || at === null || at === undefined ? [] : [{ name, at }],
  );
  if (known.length < states.length) return null;
  const { labels, points } = row;
  return {
    id,
    createdAt,
    startedAt,
    closedAt,
    canceled: row['canceled'] === true,
    labels: Array.isArray(labels) ? labels.filter((label) => typeof label === 'string') : [],
    points: typeof points === 'number' && Number.isFinite(points) ? points : null,
    states: known.toSorted((a, b) => a.at - b.at),
  };
}

export function incidentOf(row: Json): IncidentData | null {
  const id = idOf(row);
  const [startedAt, resolvedAt] = [when(row, 'startedAt'), when(row, 'resolvedAt')];
  if (
    id === '' ||
    startedAt === undefined ||
    startedAt === null ||
    resolvedAt === undefined ||
    reversed(startedAt, resolvedAt)
  )
    return null;
  const { fixedBy } = row;
  return {
    id,
    startedAt,
    resolvedAt,
    // 書いていないことと、PR 無しで直ったこと（空の配列）は違う
    fixedBy: Array.isArray(fixedBy) ? fixedBy.filter((number) => typeof number === 'number') : null,
  };
}

const parse = (part: string): unknown => {
  try {
    return JSON.parse(part) as unknown;
  } catch {
    return null;
  }
};

/** 1 行ずつ直す。読めない行は数だけを伝え、中身は書かない。同じ id が 2 つあれば、後ろの行を使う */
export async function readOutside<T extends { id: string }>(
  file: string,
  shape: (row: Json) => T | null,
  gap: Report,
): Promise<T[]> {
  // 名前や中身は、公開される CI のログに出さない
  const text = await readFile(file, 'utf8').catch(() => {
    gap('failed', '設定の files に書いたファイルを開けない');
    throw new Error('設定の files に書いたファイルを開けない');
  });
  const body = text.replace(/^\uFEFF/u, '').trim();
  const whole = body.startsWith('[')
    ? parse(body)
    : body
        .split(/\r?\n/u)
        .filter((line) => line.trim() !== '')
        .map(parse);
  if (!Array.isArray(whole)) {
    gap('failed', '設定の files に書いたファイルが、JSON Lines でも JSON の配列でもない');
    throw new Error('設定の files に書いたファイルが、JSON Lines でも JSON の配列でもない');
  }
  const rows = whole.map((row) => shape(rec(row))).filter((row) => row !== null);
  const broken = whole.length - rows.length;
  if (broken > 0)
    gap('failed', `${broken.toLocaleString('ja-JP')} 行は、id か時刻が読めないので使っていない`);
  return [...new Map(rows.map((row) => [row.id, row])).values()];
}
