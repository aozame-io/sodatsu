/** リリースごとの中身と間隔、直後に入った直し。GitHub の Releases を正とし、無ければタグで代わりにする。 */
import { TagIcon } from '@najimu/icons/preact';

import type { Pull } from '../github/pulls.ts';
import type { Repo } from '../github/repo.ts';
import { list, rec, str } from '../json.ts';
import { median, numbers, percent, round1, sum } from '../math.ts';
import { definePlugin } from '../plugin.ts';
import { DAY, HOUR } from '../time.ts';
import { dayOf, lines, type Merged, mergedOf, mid, tellsKind, UNTOLD } from './shared.ts';

type Release = { tag: string; at: number; pre: boolean; notes: number; downloads: number | null };
/** 中身は、その間の PR を全部は読んでいなければ null。0 本と見分けるため */
type Row = Release & Record<'pulls' | 'features' | 'fixes' | 'lines' | 'early', number | null>;
type Data = {
  source: 'Releases' | 'タグ' | null;
  unread: number;
  rows: Row[];
  window: number;
  /** 機能か直しかを見分けられるか */
  told: boolean;
  near: Pull['kind'][];
  far: Pull['kind'][];
};

/** タグには時刻が無いので、指すコミットの時刻を使う。既定ブランチに無いコミットは 1 つにつき 1 回 API を呼ぶので、その数の上限 */
const MAX_LOOKUPS = 50;
const PER_PAGE = 100;

/** 名前がプレリリースの形か。1.0.0-rc.1 のほか、Python の 1.0.0b1 や 1.0.dev0 */
export const isPre = (tag: string): boolean =>
  /(?:^|[^a-z\d.])v?\d+(?:\.\d+)*(?:-[a-z]|[._]?(?:a|b|c|rc|alpha|beta|pre|preview|dev)\.?\d*$)/iu.test(
    tag,
  );

type Tag = { name: string; sha: string };
/** 一覧は名前の順で、新しい順ではない。だから途中で切らずに読む */
async function allTags(repo: Repo): Promise<Tag[]> {
  const all: Tag[] = [];
  // oxlint-disable-next-line no-restricted-syntax -- 短いページが来るまで、次のページを読む
  for (let page = 1; ; page += 1) {
    // oxlint-disable-next-line no-await-in-loop -- 上と同じ
    const got = list(await repo.api(`tags?per_page=${PER_PAGE}&page=${page}`));
    all.push(
      ...got.map((row) => ({ name: str(row, 'name'), sha: str(rec(row['commit']), 'sha') })),
    );
    if (got.length < PER_PAGE) return all;
  }
}

async function commitTime(repo: Repo, sha: string): Promise<number> {
  const { commit } = rec(await repo.api(`commits/${sha}`));
  return Date.parse(str(rec(rec(commit)['committer']), 'date'));
}

async function readReleases(
  repo: Repo,
): Promise<Pick<Data, 'source' | 'unread'> & { list: Release[] }> {
  const releases = await repo.data.releases();
  const listed = releases.map(({ tag, publishedAt, prerelease, body, downloads }): Release => ({
    tag,
    at: publishedAt,
    pre: prerelease,
    notes: body.trim().length,
    downloads,
  }));
  if (listed.length > 0) return { source: 'Releases', unread: 0, list: listed };
  const tags = await allTags(repo);
  // 既定ブランチのコミットなら、一覧に時刻がある
  const commits = tags.length === 0 ? [] : await repo.data.commits();
  const known = new Map(commits.map((c) => [c.sha, c.committedAt]));
  const away = [...new Set(tags.map(({ sha }) => sha))].filter(
    (sha) => (known.get(sha) ?? null) === null,
  );
  const found = await Promise.all(
    away.slice(0, MAX_LOOKUPS).map(async (sha) => [sha, await commitTime(repo, sha)] as const),
  );
  const times = new Map([...known, ...found]);
  const dated = tags.flatMap(({ name, sha }): Release[] => {
    const at = times.get(sha) ?? null;
    return at === null ? [] : [{ tag: name, at, pre: isPre(name), notes: 0, downloads: null }];
  });
  return {
    source: dated.length === 0 ? null : 'タグ',
    unread: tags.length - dated.length,
    list: dated,
  };
}

const fixes = (kinds: readonly Pull['kind'][]): number | null =>
  percent(kinds.filter((kind) => kind === '直し').length, kinds.length);

export const releaseContents = definePlugin<Data>({
  name: 'release-contents',
  title: 'リリースの中身',
  icon: TagIcon,
  group: 'リリース',
  lead: 'PR は、マージの後で最初に出たリリースに入れる。版の系列が 2 つ以上あっても、時刻だけで分ける。',
  async collect({ repo, period }) {
    const { source, unread, list: releases } = await readReleases(repo);
    const ordered = releases.toSorted((a, b) => a.at - b.at);
    const pulls = await repo.pulls();
    const merged = mergedOf(pulls);
    const cut = repo.data
      .coverage()
      .some(({ data, gaps }) => data === 'pulls' && gaps.some(({ kind }) => kind !== 'failed'));
    const readFrom = cut ? Math.min(...pulls.map(({ created }) => created)) : 0;
    const told = tellsKind(merged) || merged.length === 0;
    const window = period.bucket === 'hour' ? 3 * HOUR : 3 * DAY;
    const after = (pr: Merged): boolean =>
      ordered.some(({ at }) => pr.merged > at && pr.merged <= at + window);
    const since = ordered[0]?.at ?? Infinity;
    const later = merged.filter((pr) => pr.merged > since);
    return {
      source,
      unread,
      window,
      told,
      near: later.filter(after).map(({ kind }) => kind),
      far: later.filter((pr) => !after(pr)).map(({ kind }) => kind),
      rows: ordered.map((release, i) => {
        const from = ordered[i - 1]?.at ?? 0;
        const mine = merged.filter((pr) => pr.merged > from && pr.merged <= release.at);
        const known = from >= readFrom;
        const next = Math.min(release.at + window, ordered[i + 1]?.at ?? Infinity);
        return {
          ...release,
          pulls: known ? mine.length : null,
          features: known && told ? mine.filter(({ kind }) => kind === '機能').length : null,
          fixes: known && told ? mine.filter(({ kind }) => kind === '直し').length : null,
          lines: known ? sum(mine.map(lines)) : null,
          // 窓がまだ終わっていなければ、数えきれていない
          early:
            !told || next > period.now || release.at < readFrom
              ? null
              : merged.filter(
                  (pr) => pr.kind === '直し' && pr.merged > release.at && pr.merged <= next,
                ).length,
        };
      }),
    };
  },
  panels({ source, unread, rows, window, told, near, far }, { period }) {
    if (source === null) return [];
    const inHours = period.bucket === 'hour';
    const steps = rows
      .slice(1)
      .map((row, i) => (row.at - (rows[i]?.at ?? 0)) / (inHours ? HOUR : DAY));
    const perRelease = numbers(rows.map((row) => row.pulls));
    const partial = perRelease.length < rows.length;
    const downloads = rows.some((row) => row.downloads !== null);
    const span = inHours ? `${window / HOUR} 時間` : `${window / DAY} 日`;
    return [
      {
        type: 'stat',
        label: 'リリース',
        value: rows.length,
        unit: '回',
        hint: `${source === 'Releases' ? 'GitHub の Releases で' : `Releases が無いので、タグで${unread === 0 ? '' : `（時刻を読んでいないもの ${unread} 個は入れずに）`}`}数えた。うちプレリリース ${rows.filter(({ pre }) => pre).length} 回`,
      },
      {
        type: 'stat',
        label: 'リリースの間隔',
        value: round1(median(steps)),
        unit: inHours ? '時間' : '日',
        hint: '中央値',
      },
      {
        type: 'stat',
        label: 'リリース 1 回の PR',
        value: mid(perRelease),
        unit: '本',
        hint: partial ? `中央値。PR を全部読んだ ${perRelease.length} 回から` : '中央値',
      },
      {
        type: 'stat',
        label: `出してから ${span}の、直しの割合`,
        value: told ? fixes(near) : null,
        unit: '%',
        hint: told
          ? `その間に入った PR ${near.length} 本のうち。それ以外の時間は ${fixes(far) ?? '—'}%（${far.length} 本）`
          : UNTOLD,
      },
      {
        type: 'table',
        title: 'リリースごと（新しい方から 15）',
        head: [
          'リリース',
          '出した日',
          'PR',
          '機能',
          '直し',
          '行',
          `${span}以内の直し`,
          'ノートの文字数',
          ...(downloads ? ['ダウンロード'] : []),
        ],
        rows: rows
          .toReversed()
          .slice(0, 15)
          .map((row) => [
            `${row.tag}${row.pre ? '（プレ）' : ''}`,
            dayOf(row.at, period.tz),
            row.pulls,
            row.features,
            row.fixes,
            row.lines,
            row.early,
            source === 'Releases' ? row.notes : null,
            ...(downloads ? [row.downloads] : []),
          ]),
      },
    ];
  },
});
