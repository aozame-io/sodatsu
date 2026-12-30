import { readdir, readFile, stat } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { promisify } from 'node:util';
import { gzip } from 'node:zlib';

import { ArchiveIcon } from '@najimu/icons/preact';

import { UsageError } from '../errors.ts';
import { pool } from '../github/client.ts';
import { num, rec, str, time } from '../json.ts';
import { percent, sum } from '../math.ts';
import type { Period } from '../period.ts';
import { definePlugin, type Panel } from '../plugin.ts';
import { BUCKET_MS, floor, short, steps } from '../time.ts';
import { bytesText, heaviest, kilo, weightUnit } from './fileParts.ts';
import { buildsTable } from './fileTables.ts';
import { dayOf, perRepo } from './shared.ts';

type Size = { at: number; bytes: number };
/** 同じ名前の成果物。古い順 */
type Kind = { name: string; sizes: Size[] };
type Built = { path: string; bytes: number; packed: number };
type Release = Size & { version: string; files: number };
type Data = {
  kinds: Kind[];
  /** 設定の builds の folder。書いていなければ null */
  built: Built[] | null;
  npm: { name: string; releases: Release[] } | null;
};

const pack = promisify(gzip);
const ROWS = 15;
const LINES = 3;
/** グラフの点の数。これより多ければ、新しい方から */
const POINTS = 60;

/** 名前に付いたコミットの sha や長い番号は、毎回変わるので、まとめる */
const plainName = (name: string): string =>
  name.replaceAll(/(?<![A-Za-z\d])(?:(?=[a-f]*\d)[\da-f]{7,40}|\d{5,})(?![A-Za-z\d])/gu, '…');

async function measure(folder: string): Promise<Built[]> {
  const entries = await readdir(folder, { recursive: true, withFileTypes: true }).catch(() => {
    throw new UsageError('設定の builds の folder を開けない。先にビルドしておく');
  });
  const files = entries.filter((entry) => entry.isFile());
  return pool(files, 8, async (entry) => {
    const path = join(entry.parentPath, entry.name);
    const [{ size }, packed] = [await stat(path), await pack(await readFile(path))];
    return {
      path: relative(folder, path).replaceAll(sep, '/'),
      bytes: size,
      packed: packed.length,
    };
  });
}

/** npm に出した版ごとの、展開した大きさ。読めなければ空 */
async function published(name: string, now: number): Promise<Release[]> {
  try {
    const res = await fetch(`https://registry.npmjs.org/${name.replace('/', '%2F')}`);
    if (!res.ok) return [];
    const about = rec(await res.json());
    const times = rec(about['time']);
    return (
      Object.entries(rec(about['versions']))
        // 名前を取るためだけに出す、空の版
        .filter(([version]) => !/^0\.0\.0(?:-|$)/u.test(version))
        .flatMap(([version, one]) => {
          const dist = rec(rec(one)['dist']);
          const at = time(times, version);
          const bytes = num(dist, 'unpackedSize');
          // 古い版には、大きさの記録が無い
          if (at === null || at > now || bytes === 0 || str(rec(one), 'deprecated') !== '')
            return [];
          return [{ version, at, bytes, files: num(dist, 'fileCount') }];
        })
        .toSorted((a, b) => a.at - b.at)
    );
  } catch {
    return [];
  }
}

function versions(name: string, releases: readonly Release[]): Panel {
  const [unit, size] = weightUnit(releases.map(({ bytes }) => bytes));
  return {
    type: 'line',
    title: `${name} の版ごとの大きさ`,
    unit,
    points: releases.map(({ version, bytes }) => ({ label: version, value: size(bytes) })),
  };
}

const change = (sizes: readonly Size[]): number | null => {
  const [before, last] = [sizes.at(-2), sizes.at(-1)];
  return before === undefined || last === undefined
    ? null
    : percent(last.bytes - before.bytes, before.bytes);
};
/** 区切りごとの、最後の大きさ。残さなかった区切りは、その前の大きさのまま */
function eachBucket(sizes: readonly Size[], { bucket, tz }: Period): Size[] {
  const last = new Map(sizes.map(({ at, bytes }) => [floor(at, bucket, tz), bytes]));
  const [from, to] = [Math.min(...last.keys()), Math.max(...last.keys())];
  let bytes = 0;
  return steps(from, to, BUCKET_MS[bucket])
    .map((at) => {
      bytes = last.get(at) ?? bytes;
      return { at, bytes };
    })
    .slice(-POINTS);
}
const lastOf = (kinds: readonly Kind[]): number =>
  sum(kinds.map(({ sizes }) => sizes.at(-1)?.bytes ?? 0));

export const buildSize = definePlugin<Data>({
  name: 'build-size',
  title: 'ビルドした物の大きさ',
  icon: ArchiveIcon,
  group: '量と大きさ',
  follows: 'all',
  async collect({ repo, period }) {
    const { builds = {}, npm } = repo.options;
    const wanted = builds.artifacts;
    const all = await repo.data.artifacts();
    // PR の途中のものを混ぜると、増えたのか、違う物なのかが分からない
    const mine = all.filter(
      ({ name, branch, fork }) =>
        branch === repo.branch &&
        !fork &&
        (wanted === undefined ||
          (typeof wanted === 'string' ? wanted === name : name.search(wanted) >= 0)),
    );
    const releases = npm === undefined ? [] : await published(npm, period.now);
    return {
      kinds: [...Map.groupBy(mine, ({ name }) => plainName(name))]
        .map(([name, rows]) => ({
          name,
          sizes: rows.map(({ createdAt, bytes }) => ({ at: createdAt, bytes })),
        }))
        .toSorted((a, b) => lastOf([b]) - lastOf([a])),
      built: builds.folder === undefined ? null : await measure(builds.folder),
      npm: npm === undefined || releases.length === 0 ? null : { name: npm, releases },
    };
  },
  panels({ kinds, built, npm }, { repo, period }) {
    const panels: Panel[] = [];
    if (built !== null) {
      const packed = sum(built.map((one) => one.packed));
      panels.push(
        {
          type: 'stat',
          label: 'ビルドした物',
          value: bytesText(sum(built.map(({ bytes }) => bytes))),
          hint: `${built.length.toLocaleString('ja-JP')} ファイル。1 つずつ gzip で縮めると、合わせて ${bytesText(packed)}`,
        },
        {
          type: 'table',
          title: 'ビルドした物の、大きいファイル',
          head: ['ファイル', 'KB', 'gzip の KB'],
          rows: heaviest(built, ({ bytes }) => bytes)
            .slice(0, ROWS)
            .map((one) => [one.path, kilo(one.bytes), kilo(one.packed)]),
        },
      );
    }
    const latest = npm?.releases.at(-1);
    if (npm !== null && latest !== undefined) {
      panels.push({
        type: 'stat',
        label: `npm の ${npm.name}`,
        value: bytesText(latest.bytes),
        hint: `${latest.version} を展開した大きさ。${latest.files.toLocaleString('ja-JP')} ファイル。使うパッケージの分は入らない`,
      });
      if (npm.releases.length > 1) panels.push(versions(npm.name, npm.releases.slice(-POINTS)));
    }
    if (kinds.length === 0) return panels;
    panels.push({
      type: 'table',
      title: `${repo.branch} の CI が残した成果物`,
      head: ['名前', 'いまの KB', 'ひとつ前から（%）', '残した回数', '最後の日'],
      rows: kinds
        .slice(0, ROWS)
        .map(({ name, sizes }) => [
          name,
          kilo(sizes.at(-1)?.bytes ?? 0),
          change(sizes),
          sizes.length,
          dayOf(sizes.at(-1)?.at ?? 0, period.tz),
        ]),
    });
    const moving = kinds.filter(({ sizes }) => new Set(sizes.map(({ bytes }) => bytes)).size > 1);
    moving.slice(0, LINES).forEach(({ name, sizes }) => {
      const points = eachBucket(sizes, period);
      if (points.length < 2) return;
      const [unit, size] = weightUnit(points.map(({ bytes }) => bytes));
      panels.push({
        type: 'line',
        title: `成果物 ${name} の大きさ`,
        unit,
        points: points.map(({ at, bytes }) => ({
          label: short(at, period.bucket, period.tz),
          value: size(bytes),
        })),
      });
    });
    panels.push({
      type: 'text',
      text: '成果物の大きさは、GitHub が縮めた後のもの。試験の結果や画面写真など、配らない物も入る。設定の builds で選べる。',
    });
    return panels;
  },
  tables: ({ kinds, npm }) => {
    const all = [
      ...kinds.flatMap(({ name, sizes }) =>
        sizes.map((size) => ({ ...size, from: 'CI の成果物', name })),
      ),
      ...(npm?.releases ?? []).map((size) => ({ ...size, from: 'npm', name: npm?.name ?? '' })),
    ];
    return all.length === 0 ? [] : [buildsTable(all)];
  },
  overview: (all) =>
    all.every(({ data }) => data.kinds.length === 0 && data.built === null && data.npm === null)
      ? []
      : [
          perRepo(
            'いちばん新しい物の大きさ',
            ['ビルドした物（KB）', 'npm のパッケージ（KB）', 'CI の成果物（KB）'],
            all,
            (data) => {
              const built = data.flatMap((d) => d.built ?? []);
              const npm = data.flatMap((d) => d.npm?.releases.at(-1)?.bytes ?? []);
              const kinds = data.flatMap((d) => d.kinds);
              return [
                built.length === 0 ? null : kilo(sum(built.map(({ bytes }) => bytes))),
                npm.length === 0 ? null : kilo(sum(npm)),
                kinds.length === 0 ? null : kilo(lastOf(kinds)),
              ];
            },
          ),
        ],
});
