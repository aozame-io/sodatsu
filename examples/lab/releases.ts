/** リリースごとの中身と間隔、直後に入った直し。GitHub の Releases を正とし、無ければタグで代わりにする。 */
import { definePlugin, median, percent, type Pull, type Repo, round1, sum } from '../../src/index.ts';
import { allPages, DAY, dayOf, HOUR, linesOf, type Merged, mergedOf, mid } from './shared.ts';

type Release = { tag: string; at: number; pre: boolean; notes: number; downloads: number | null };
type Raw = {
  tag_name: string;
  published_at: string | null;
  draft: boolean;
  prerelease: boolean;
  body: string | null;
  assets: { download_count: number }[];
};
type Row = Release & { pulls: number; features: number; fixes: number; lines: number; early: number | null };
type Data = { source: 'Releases' | 'タグ' | null; rows: Row[]; drafts: number; window: number; near: Pull['kind'][]; far: Pull['kind'][] };

/** タグには時刻が無いので、指すコミットの時刻を読む。1 つにつき 1 回 API を呼ぶので、新しい方から */
const MAX_TAGS = 50;

async function readReleases(repo: Repo): Promise<Pick<Data, 'source' | 'drafts'> & { list: Release[] }> {
  const raw = await allPages<Raw>(repo, 'releases');
  // 下書きは、書ける権限で読んだときだけ混ざる。まだ出していないので数えない
  const drafts = raw.filter(({ draft }) => draft).length;
  const list = raw.flatMap((r): Release[] =>
    r.draft || r.published_at === null
      ? []
      : [
          {
            tag: r.tag_name,
            at: Date.parse(r.published_at),
            pre: r.prerelease,
            notes: r.body?.trim().length ?? 0,
            downloads: r.assets.length === 0 ? null : sum(r.assets.map((a) => a.download_count)),
          },
        ],
  );
  if (list.length > 0) return { source: 'Releases', drafts, list };
  const tags = (await repo.api(`tags?per_page=${MAX_TAGS}`)) as { name: string; commit: { sha: string } }[];
  const dated = await Promise.all(
    tags.map(async ({ name, commit }): Promise<Release> => {
      const got = (await repo.api(`commits/${commit.sha}`)) as { commit: { committer: { date: string } } };
      return { tag: name, at: Date.parse(got.commit.committer.date), pre: /-[a-z]/i.test(name), notes: 0, downloads: null };
    }),
  );
  return { source: dated.length === 0 ? null : 'タグ', drafts, list: dated };
}

export const releaseContents = definePlugin<Data>({
  name: 'lab-releases',
  title: 'リリースの中身（試作）',
  lead: 'PR は、マージの後で最初に出たリリースに入れる。版の系列が 2 つ以上あっても、時刻だけで分ける。',
  async collect({ repo, period }) {
    const { source, drafts, list } = await readReleases(repo);
    const ordered = list.toSorted((a, b) => a.at - b.at);
    const merged = mergedOf(await repo.pulls());
    const window = period.bucket === 'hour' ? 3 * HOUR : 3 * DAY;
    const after = (pr: Merged): boolean => ordered.some(({ at }) => pr.merged > at && pr.merged <= at + window);
    const since = ordered[0]?.at ?? Infinity;
    const later = merged.filter((pr) => pr.merged > since);
    return {
      source,
      drafts,
      window,
      near: later.filter(after).map(({ kind }) => kind),
      far: later.filter((pr) => !after(pr)).map(({ kind }) => kind),
      rows: ordered.map((release, i) => {
        const from = ordered[i - 1]?.at ?? 0;
        const mine = merged.filter((pr) => pr.merged > from && pr.merged <= release.at);
        const next = Math.min(release.at + window, ordered[i + 1]?.at ?? Infinity);
        return {
          ...release,
          pulls: mine.length,
          features: mine.filter(({ kind }) => kind === '機能').length,
          fixes: mine.filter(({ kind }) => kind === '直し').length,
          lines: sum(mine.map(linesOf)),
          // 窓がまだ終わっていなければ、数えきれていない
          early:
            next > period.now
              ? null
              : merged.filter((pr) => pr.kind === '直し' && pr.merged > release.at && pr.merged <= next).length,
        };
      }),
    };
  },
  panels({ source, rows, drafts, window, near, far }, { period }) {
    if (source === null) return [];
    const inHours = period.bucket === 'hour';
    const steps = rows.slice(1).map((row, i) => (row.at - (rows[i]?.at ?? 0)) / (inHours ? HOUR : DAY));
    const downloads = rows.some((row) => row.downloads !== null);
    const span = inHours ? `${window / HOUR} 時間` : `${window / DAY} 日`;
    const fixes = (kinds: readonly Pull['kind'][]): number | null =>
      percent(kinds.filter((kind) => kind === '直し').length, kinds.length);
    return [
      {
        type: 'stat',
        label: 'リリース',
        value: rows.length,
        unit: '回',
        hint: `${source === 'Releases' ? 'GitHub の Releases で' : `Releases が無いので、タグ（新しい方から ${MAX_TAGS} 個まで）で`}数えた。うちプレリリース ${rows.filter(({ pre }) => pre).length} 回${drafts > 0 ? `。下書き ${drafts} 個は数えていない` : ''}`,
      },
      { type: 'stat', label: 'リリースの間隔', value: round1(median(steps)), unit: inHours ? '時間' : '日', hint: '中央値' },
      { type: 'stat', label: 'リリース 1 回の PR', value: mid(rows.map((row) => row.pulls)), unit: '本', hint: '中央値' },
      {
        type: 'stat',
        label: `出してから ${span}の、直しの割合`,
        value: fixes(near),
        unit: '%',
        hint: `その間に入った PR ${near.length} 本のうち。それ以外の時間は ${fixes(far) ?? '—'}%（${far.length} 本）`,
      },
      {
        type: 'table',
        title: 'リリースごと（新しい方から 15）',
        head: ['リリース', '出した日', 'PR', '機能', '直し', '行', `${span}以内の直し`, 'ノートの文字数', ...(downloads ? ['ダウンロード'] : [])],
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
