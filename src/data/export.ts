/**
 * 取ったデータを、指標とは別に、決まった形のファイルに書き出す。
 * リポジトリごとに、種類ごとの JSON Lines と、何が取れて何が取れなかったかの manifest.json。
 */
import { appendFile, mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { RateLimitError } from '../github/client.ts';
import { linksOf } from '../github/links.ts';
import { toRun } from '../github/runs.ts';
import { keysOf } from '../keys.ts';
import type { Data } from './read.ts';
import { type Coverage, type Dataset, DATASETS, type RunData } from './types.ts';

/** 形を、読む側が直さないと読めないように変えたら上げる */
const FORMAT = 1;

/** 1 回の CI、1 つのコミットごとに API を呼ぶので、頼まれたときだけ読むもの */
export const HEAVY: readonly Dataset[] = ['jobs', 'failures', 'commitFiles'];

/** 一度に書く行の数 */
const CHUNK = 500;

export type Manifest = {
  tool: 'sodatsu';
  format: typeof FORMAT;
  repo: string;
  asOf: string;
  defaultBranch: string;
  /** 読んだ範囲で、欠けが無い（設定で絞ったものは、欠けに入れない） */
  complete: boolean;
  /** rows が null のものは、ファイルが無い。0 は、読んだうえで 1 つも無かった */
  data: Partial<Record<Dataset, { rows: number | null; gaps: Coverage['gaps'] }>>;
  /** 読まなかったもの */
  skipped: Dataset[];
};

/** At で終わる名前（と at）の数を、ISO 8601 にする。ジョブの時刻も同じ */
const TIMES = /(?:^at|At)$|^(?:queued|start|end)$/u;
const line = (row: object): string =>
  JSON.stringify(row, (key, value: unknown) =>
    typeof value === 'number' && TIMES.test(key) ? new Date(value).toISOString() : value,
  );

/** 種類ごとの読み方。中に入れ子で持つもの（PR のコミットとファイル）も、そのまま 1 行に入れる */
function readers(data: Data): Record<Dataset, () => Promise<object[]>> {
  const ran = async (): Promise<RunData[]> => {
    const allRuns = await data.runs();
    return allRuns.filter((run) => run.conclusion !== null);
  };
  return {
    pulls: () => data.pulls(),
    runs: async () => {
      const [runs, pulls] = [await data.runs(), await data.pulls()];
      const linkable = pulls.map((pr) => ({
        number: pr.number,
        branch: pr.headBranch,
        headRepo: pr.headRepo,
        created: pr.createdAt,
        closed: pr.closedAt,
        shas: pr.commits.map(({ sha }) => sha),
      }));
      const ofPulls = runs
        .filter(({ event }) => event.startsWith('pull_request'))
        .map((run) => ({ ...toRun(run) }));
      const links = new Map(linksOf(linkable, ofPulls).map((link) => [link.run.id, link]));
      return runs.map((run) => {
        const link = links.get(run.id);
        return { ...run, pull: link?.pull ?? null, pullBy: link?.by ?? null };
      });
    },
    attempts: async () => {
      const allRuns = await data.runs();
      return data.attempts(
        allRuns.flatMap(({ id, attempt }) =>
          Array.from({ length: attempt - 1 }, (_, i) => ({ id, attempt: i + 1 })),
        ),
      );
    },
    jobs: async () => {
      const runs = await ran();
      const jobs = await data.jobs(runs);
      return runs.flatMap(({ id, attempt }, i) =>
        (jobs[i] ?? []).map((job) => ({ run: id, attempt, ...job })),
      );
    },
    failures: () => data.failures(),
    commits: () => data.commits(),
    commitFiles: async () => {
      const commits = await data.commits();
      const shas = commits.map(({ sha }) => sha);
      const files = await data.commitFiles(shas);
      return shas.map((sha, i) => ({ sha, files: files[i] ?? [] }));
    },
    issues: () => data.issues(),
    milestones: () => data.milestones(),
    labels: () => data.labels(),
    events: () => data.events(),
    comments: () => data.comments(),
    reviews: () => data.reviews(),
    releases: () => data.releases(),
    deployments: () => data.deployments(),
    results: () => data.results(),
    files: () => data.files(),
    artifacts: () => data.artifacts(),
    tickets: () => data.tickets(),
    incidents: () => data.incidents(),
    uptime: () => data.uptime(),
  };
}

const ALL = keysOf(DATASETS);

/** 1 つ落ちても、残りは書く。落ちたものは manifest に残る。回数の上限に当たったら、そこから先は読まない */
export async function exportData(
  data: Data,
  out: string,
  { skip = [], now = Date.now() }: { skip?: readonly Dataset[]; now?: number } = {},
): Promise<{ manifest: Manifest; limited: RateLimitError | null }> {
  const dir = join(out, data.repo.name.replace('/', '--'));
  await mkdir(dir, { recursive: true });
  const read = readers(data);
  const rows = new Map<Dataset, number>();
  let limited: RateLimitError | null = null;
  // 途中で止まったときに、古い manifest が新しいファイルを指さないようにする
  await rm(join(dir, 'manifest.json'), { force: true });
  // oxlint-disable-next-line no-restricted-syntax -- 1 種類ずつ書き、API の回数の上限に当たったら、そこから先は読まない
  for (const name of ALL) {
    const file = join(dir, `${name}.jsonl`);
    // 前に書いたものが、今回も取れたように残らないようにする
    // oxlint-disable-next-line no-await-in-loop -- 上と同じ
    await rm(file, { force: true });
    if (skip.includes(name) || limited !== null) continue;
    try {
      // oxlint-disable-next-line no-await-in-loop -- 上と同じ
      const got = await read[name]();
      // 1 つの文字列にすると、大きなリポジトリで長さの上限に当たる。writeFile に繰り返しを渡す書き方は、
      // Bun 1.4.5 で中身が壊れる（途中に NUL が入る）ので使わない
      // oxlint-disable-next-line no-await-in-loop -- 上と同じ
      await writeFile(`${file}.part`, '');
      // oxlint-disable-next-line no-restricted-syntax -- 同じファイルに、前から順に足す
      for (let i = 0; i < got.length; i += CHUNK)
        // oxlint-disable-next-line no-await-in-loop -- 同じファイルに、前から順に足す
        await appendFile(
          `${file}.part`,
          got
            .slice(i, i + CHUNK)
            .map((row) => `${line(row)}\n`)
            .join(''),
        );
      // oxlint-disable-next-line no-await-in-loop -- 書き終えてから名前を変える
      await rename(`${file}.part`, file);
      rows.set(name, got.length);
    } catch (error) {
      // 訳は coverage に残っている
      if (error instanceof RateLimitError) limited = error;
    }
  }
  const covered = new Map(data.coverage().map((row) => [row.data, row]));
  const wanted = ALL.filter((name) => !skip.includes(name));
  const manifest: Manifest = {
    tool: 'sodatsu',
    format: FORMAT,
    repo: data.repo.name,
    asOf: new Date(now).toISOString(),
    defaultBranch: data.repo.defaultBranch,
    complete: false,
    data: {},
    skipped: [...skip],
  };
  wanted.forEach((name) => {
    const gaps = [...(covered.get(name)?.gaps ?? [])];
    if (!rows.has(name) && gaps.every(({ kind }) => kind === 'setting'))
      gaps.push({
        kind: 'failed',
        text:
          limited === null
            ? '元になるデータを読めなかった'
            : 'API の回数の上限に当たったので、読んでいない',
      });
    manifest.data[name] = { rows: rows.get(name) ?? null, gaps };
  });
  manifest.complete = wanted.every(
    (name) => manifest.data[name]?.gaps.every(({ kind }) => kind === 'setting') === true,
  );
  await writeFile(join(dir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  return { manifest, limited };
}
