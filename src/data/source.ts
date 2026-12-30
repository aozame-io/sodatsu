/** 一覧を読み、読めた数と、取れなかったものを残す。データの種類ごとの読み方は、これを使って書く。 */
import {
  type Download,
  type Graph,
  type Api,
  RateLimitError,
  ApiError,
  pool,
} from '../github/client.ts';
import type { Json } from '../json.ts';
import { once } from '../once.ts';
import type { Ask } from './ask.ts';
import { openLists, type Listing } from './lists.ts';
import type { OutsideFiles } from './outside.ts';
import type { Dataset, Coverage, Gap } from './types.ts';

/**
 * CI が残したファイルの場所。artifacts は GitHub Actions の成果物の名前（正規表現でもよい）。
 * folder は手元のフォルダで、中に 1 回ずつ、コミットの sha か時刻（ISO 8601）を名前にしたフォルダを置く
 */
export type ResultsFrom = { artifacts?: string | RegExp; folder?: string };

export type DataOptions = {
  repo: string;
  /** これより前に始まったものは読まない */
  since: number | null;
  /** 読む PR の数の上限。新しい方から */
  maxPulls: number;
  /** ほかの一覧（CI の実行、コメントなど）の、種類ごとの上限。新しい方から。省くと 20000 */
  maxRows?: number;
  /** 控えのフォルダ */
  cache: string;
  /** CI が残したテスト結果とカバレッジの場所 */
  results?: ResultsFrom;
  /** 手元のクローン。省くと、ファイルは GitHub から読む */
  clone?: string;
  /** GitHub の外の課題と障害のファイル */
  files?: OutsideFiles;
  /** 成果物を読む。省くと、成果物は読めない */
  download?: Download;
  /** PR をまとめて読む。省くと、1 本ずつ読む */
  graph?: Graph;
  /** パッケージのことを、外の公開の置き場に聞く。省くと、聞かない */
  ask?: Ask;
};

/** 後から変わるもの。変わった順に並べて、前に読んだ後の分だけを読む */
export const updated = (path: string) => () => ({
  path: `${path}&sort=updated&direction=desc`,
  at: 'updated_at',
});
/** 後から変わらないもの。増えた分だけを読む */
export const added = (path: string) => () => ({ path, at: 'created_at' });

const sinceText = (since: number): string =>
  `${new Date(since).toISOString().slice(0, 10)} より後だけ`;

/** 1 つのリポジトリの、データの読み口。訳や数は、どの種類のデータのものかを付けて残す */
export function openSource(api: Api, options: DataOptions) {
  const base = `repos/${options.repo}`;
  const { since, maxRows = 20_000, cache } = options;
  const covered = new Map<Dataset, Coverage>();
  const cover = (data: Dataset): Coverage => {
    const row = covered.get(data) ?? { data, count: null, gaps: [] };
    covered.set(data, row);
    return row;
  };
  const gap = (data: Dataset, kind: Gap['kind'], text: string): void => {
    const { gaps } = cover(data);
    if (!gaps.some((had) => had.text === text)) gaps.push({ kind, text });
  };
  const add = (data: Dataset, count: number): void => {
    const row = cover(data);
    row.count = (row.count ?? 0) + count;
  };
  /** 読めなかった訳を残してから投げる。訳には、リポジトリの名前を書かない */
  const explained = async <T>(data: Dataset, work: () => Promise<T>): Promise<T> => {
    try {
      return await work();
    } catch (error) {
      if (error instanceof RateLimitError) gap(data, 'failed', 'API の回数の上限に当たった');
      else if (error instanceof ApiError && [401, 403, 404, 410].includes(error.status))
        gap(
          data,
          'failed',
          `読めなかった（HTTP ${error.status}）。トークンの権限が足りないか、使っていない機能`,
        );
      else gap(data, 'failed', '読んでいる途中で落ちた');
      throw error;
    }
  };
  /** 読めた数も数える */
  const reading = async <T>(data: Dataset, work: () => Promise<T[]>): Promise<T[]> => {
    const rows = await explained(data, work);
    add(data, rows.length);
    return rows;
  };

  const lists = openLists(api, { base, since, maxRows, cache });
  const { pages } = lists;
  const all = async <T>(data: Dataset, path: string, listing: Listing<T>): Promise<T[]> => {
    const { rows, cut, total } = await (listing.changed === undefined
      ? pages(path, listing)
      : lists.kept(path, listing));
    if (since !== null && listing.at !== undefined) gap(data, 'setting', sinceText(since));
    const count = rows.length.toLocaleString('ja-JP');
    if (cut) gap(data, 'limit', `${listing.what ?? ''}新しい方から ${count} 件だけ`);
    else if (total !== Infinity && rows.length < total)
      gap(data, 'limit', `GitHub は ${total} 件と言うが、${rows.length} 件しか返さなかった`);
    return rows;
  };
  const simple = <T>(
    data: Dataset,
    path: string,
    listing: Omit<Listing<T[]>, 'shape'>,
    shape: (row: Json) => T[],
  ): (() => Promise<T[]>) =>
    once(() =>
      reading(data, async () => {
        const rows = await all(data, path, { ...listing, shape });
        return rows.flat();
      }),
    );

  /** 1 つにつき 1 度 API を呼ぶもの。同じものは 1 回しか読まない */
  const each = <I, R>(
    data: Dataset,
    nameOf: (item: I) => string,
    read: (item: I) => Promise<R>,
  ) => {
    const got = new Map<string, Promise<R>>();
    const one = async (item: I): Promise<R> => {
      const row = await explained(data, () => read(item));
      add(data, 1);
      return row;
    };
    return (items: readonly I[]): Promise<R[]> =>
      pool(items, 8, (item) => {
        const name = nameOf(item);
        const work = got.get(name) ?? one(item);
        got.set(name, work);
        return work;
      });
  };

  /** 設定の since より前を読まなかったと残す */
  const narrowed = (data: Dataset): void => {
    if (since !== null) gap(data, 'setting', sinceText(since));
  };

  return {
    api,
    base,
    options,
    gap,
    narrowed,
    reading,
    pages,
    all,
    simple,
    each,
    coverage: () => [...covered.values()],
    finish: lists.finish,
  };
}
export type Source = ReturnType<typeof openSource>;
