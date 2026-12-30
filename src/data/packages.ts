/**
 * パッケージの新しい版と、公開されている弱点を調べる。送るのは、パッケージの名前と版だけ。
 * 弱点は OSV（https://google.github.io/osv.dev/api/）に聞く。
 */
import { join } from 'node:path';

import { pool } from '../github/client.ts';
import { type Json, list, rec, str } from '../json.ts';
import { type Ask, AskError } from './ask.ts';
import { cached } from './cache.ts';
import { compareVersions, isPre } from './versions.ts';

export type Tool = 'npm' | 'Cargo' | 'Go' | 'Python';
export type Installed = { tool: Tool; name: string; version: string };

/** latest が null なら、公開の置き場に無い。stopped は、使うのをやめるように書いてあるもの */
export type Latest = { latest: string | null; stopped: boolean };
export type Level = '重大' | '高' | '中' | '低' | '不明';
export type Advisory = {
  id: string;
  installed: Installed;
  summary: string;
  level: Level;
  /** 直った版。まだ無いか、書いていなければ null */
  fixed: string | null;
};
/** unread は、確かめられなかったパッケージの数 */
export type Advisories = { found: Advisory[]; unread: number };

const parsed = async (answer: Promise<string>): Promise<Json> => rec(JSON.parse(await answer));

const cratePath = (name: string): string => {
  const low = name.toLowerCase();
  if (low.length < 3) return `${low.length}/${low}`;
  return low.length === 3
    ? `3/${low.slice(0, 1)}/${low}`
    : `${low.slice(0, 2)}/${low.slice(2, 4)}/${low}`;
};
const LATEST: Record<Tool, (ask: Ask, name: string, version: string) => Promise<Latest>> = {
  npm: async (ask, name, version) => {
    const base = 'https://registry.npmjs.org';
    const path = name.replace('/', '%2F');
    const tags = await parsed(ask(`${base}/-/package/${path}/dist-tags`));
    const own = await parsed(ask(`${base}/${path}/${encodeURIComponent(version)}`));
    return { latest: str(tags, 'latest') || null, stopped: str(own, 'deprecated') !== '' };
  },
  Cargo: async (ask, name, version) => {
    const text = await ask(`https://index.crates.io/${cratePath(name)}`);
    const rows = text
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => rec(JSON.parse(line)));
    const usable = rows.filter((row) => row['yanked'] !== true).map((row) => str(row, 'vers'));
    const latest = usable
      .filter((one) => !isPre(one))
      .toSorted(compareVersions)
      .at(-1);
    const stopped = rows.some((row) => str(row, 'vers') === version && row['yanked'] === true);
    return { latest: latest ?? null, stopped };
  },
  Go: async (ask, name) => {
    // 大文字は「!」と小文字で書く決まり
    const path = name.replaceAll(/[A-Z]/gu, (one) => `!${one.toLowerCase()}`);
    const got = await parsed(ask(`https://proxy.golang.org/${path}/@latest`));
    return { latest: str(got, 'Version').replace(/^v/u, '') || null, stopped: false };
  },
  Python: async (ask, name, version) => {
    const got = await parsed(ask(`https://pypi.org/pypi/${encodeURIComponent(name)}/json`));
    const files = list(rec(got['releases'])[version]);
    const stopped = files.length > 0 && files.every((file) => file['yanked'] === true);
    return { latest: str(rec(got['info']), 'version') || null, stopped };
  },
};

/** 順番は入力と同じ。聞けなかったものは null */
export const latestOf = (ask: Ask, all: readonly Installed[]): Promise<(Latest | null)[]> =>
  pool(all, 8, async ({ tool, name, version }) => {
    try {
      return await LATEST[tool](ask, name, version);
    } catch (error) {
      const gone = error instanceof AskError && (error.status === 404 || error.status === 410);
      return gone ? { latest: null, stopped: false } : null;
    }
  });

const OSV = 'https://api.osv.dev/v1';
const ECOSYSTEM: Record<Tool, string> = {
  npm: 'npm',
  Cargo: 'crates.io',
  Go: 'Go',
  Python: 'PyPI',
};
/** 1 回にまとめて聞く数 */
const BATCH = 500;
type Hit = { installed: Installed; id: string; modified: string };
type Asked = { installed: Installed; token: string };

async function hitsOf(ask: Ask, asked: readonly Asked[]): Promise<Hit[]> {
  if (asked.length === 0) return [];
  const got = await parsed(
    ask(`${OSV}/querybatch`, {
      queries: asked.map(({ installed: { tool, name, version }, token }) => ({
        package: { name, ecosystem: ECOSYSTEM[tool] },
        version,
        ...(token === '' ? {} : { page_token: token }),
      })),
    }),
  );
  const results = list(got['results']);
  // 数が合わない答えを、弱点なしと読まない
  if (results.length !== asked.length) throw new Error('OSV の答えの数が合わない');
  const more = asked.flatMap(({ installed }, i): Asked[] => {
    const token = str(results[i] ?? {}, 'next_page_token');
    return token === '' ? [] : [{ installed, token }];
  });
  const hits = asked.flatMap(({ installed }, i) =>
    list(results[i]?.['vulns']).map((row) => ({
      installed,
      id: str(row, 'id'),
      modified: str(row, 'modified'),
    })),
  );
  return [...hits, ...(await hitsOf(ask, more))];
}

const LEVELS: Readonly<Record<string, Level>> = {
  CRITICAL: '重大',
  HIGH: '高',
  MODERATE: '中',
  MEDIUM: '中',
  LOW: '低',
};
export const LEVEL_ORDER: readonly Level[] = ['重大', '高', '中', '低', '不明'];

/** いまの版が入る範囲の、直った版。同じ記録に、枝ごとの範囲がいくつか書いてある */
function fixedIn(record: Json, { tool, name, version }: Installed): string | null {
  const ranges = list(record['affected'])
    .filter(({ package: own }) => {
      const { name: other, ecosystem } = rec(own);
      return ecosystem === ECOSYSTEM[tool] && String(other).toLowerCase() === name.toLowerCase();
    })
    .flatMap((one) => list(one['ranges']))
    .filter((range) => range['type'] !== 'GIT');
  const fixes = ranges.flatMap((range) =>
    list(range['events'])
      .map((event) => str(event, 'fixed'))
      .filter((fixed) => fixed !== '' && compareVersions(fixed, version) > 0),
  );
  return fixes.toSorted(compareVersions)[0] ?? null;
}

type Detail = { hit: Hit; record: Json | null };
const namesOf = ({ hit, record }: Detail): string[] => {
  const aliases = record?.['aliases'];
  return [hit.id, ...(Array.isArray(aliases) ? aliases.map(String) : [])];
};
/** 同じ弱点が、GHSA と RUSTSEC のように、いくつもの名前で載っている。GHSA があればそれを残す */
function merged(details: readonly Detail[]): Detail[] {
  const kept: Detail[] = [];
  details
    .toSorted((a, b) => Number(b.hit.id.startsWith('GHSA-')) - Number(a.hit.id.startsWith('GHSA-')))
    .forEach((one) => {
      const names = namesOf(one);
      if (!kept.some((had) => namesOf(had).some((name) => names.includes(name)))) kept.push(one);
    });
  return kept;
}

export async function advisoriesOf(
  ask: Ask,
  all: readonly Installed[],
  cache: string,
): Promise<Advisories> {
  const batches = Array.from({ length: Math.ceil(all.length / BATCH) }, (_, i) =>
    all.slice(i * BATCH, (i + 1) * BATCH),
  );
  let unread = 0;
  const hits = await pool(batches, 2, (batch) =>
    hitsOf(
      ask,
      batch.map((installed) => ({ installed, token: '' })),
    ).catch(() => {
      unread += batch.length;
      return [];
    }),
  );
  const flat = hits.flat();
  const ids = [...new Map(flat.map((hit) => [hit.id, hit])).values()];
  const records = await pool(ids, 8, ({ id, modified }) =>
    cached(join(cache, `osv-${id.replaceAll(/[^\w-]/gu, '_')}.json`), modified || null, () =>
      parsed(ask(`${OSV}/vulns/${encodeURIComponent(id)}`)),
    ).catch(() => null),
  );
  const recordOf = new Map(ids.map(({ id }, i) => [id, records[i] ?? null]));
  const details = flat
    .map((hit): Detail => ({ hit, record: recordOf.get(hit.id) ?? null }))
    .filter(({ record }) => record?.['withdrawn'] === undefined);
  const found = [
    ...Map.groupBy(details, ({ hit }) => JSON.stringify(hit.installed)).values(),
  ].flatMap((own) =>
    merged(own).map(({ hit: { id, installed }, record }): Advisory => {
      const written = str(rec(record?.['database_specific']), 'severity').toUpperCase();
      return {
        id,
        installed,
        summary: record === null ? '中身を読めなかった' : str(record, 'summary'),
        // MAL は、わざと悪いことをするパッケージ
        level: id.startsWith('MAL-') ? '重大' : (LEVELS[written] ?? '不明'),
        fixed: record === null ? null : fixedIn(record, installed),
      };
    }),
  );
  return {
    found: found.toSorted((a, b) => LEVEL_ORDER.indexOf(a.level) - LEVEL_ORDER.indexOf(b.level)),
    unread,
  };
}
