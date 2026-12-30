/** サイトの稼働確認の記録。1 行に 1 回分。sodatsu ping が書き、ほかの監視の道具の結果も同じ形なら読める。 */
import { type Json, num, str, time } from '../json.ts';
import type { UptimeData } from './types.ts';

const LONGEST = 80;

export function uptimeOf(row: Json): UptimeData | null {
  const site = str(row, 'site').trim();
  const at = time(row, 'at');
  const { ok } = row;
  if (site === '' || at === null || typeof ok !== 'boolean') return null;
  const ms = num(row, 'ms');
  return {
    id: `${site}\n${at}`,
    site,
    at,
    ok,
    status: num(row, 'status') || null,
    ms: typeof row['ms'] === 'number' && ms >= 0 ? ms : null,
    // 決まった言葉を書く欄だが、ほかの道具は長い文を入れるかもしれない
    reason: str(row, 'reason').slice(0, LONGEST) || null,
  };
}

export type Outage = { site: string; from: number; /** 続いていれば null */ to: number | null };
/** 1 つのサイトの、落ちていた区間。古い順の記録から、落ちた回から次に通った回までとみなす */
export function outagesOf(rows: readonly UptimeData[]): Outage[] {
  const out: Outage[] = [];
  let from: number | null = null;
  // oxlint-disable-next-line no-restricted-syntax -- いつから落ちているかを持って、古い順に進む
  for (const { site, at, ok } of rows) {
    if (!ok) from ??= at;
    else if (from !== null) {
      out.push({ site, from, to: at });
      from = null;
    }
  }
  const [first] = rows;
  if (from !== null && first !== undefined) out.push({ site: first.site, from, to: null });
  return out;
}
