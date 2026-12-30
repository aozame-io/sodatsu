/**
 * 作り物のデータでレポートを書き出す。PR のプレビュー（.github/workflows/preview.yml）と、手元で画面を見るときに使う。
 * GitHub も、パッケージの置き場も読まない。時刻も決めてあるので、同じコードなら同じ数字になり、PR と main を見くらべられる。
 *
 *   bun scripts/demo.ts <フォルダ>
 *
 * <フォルダ>/index.html に内側向け（まとめと 3 つのリポジトリ）、<フォルダ>/public/ に公開向けを書く。
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { build, type Config, standard } from '../src/index.ts';
import { write } from '../src/write.ts';
import { ago, fakeGitHub, type FakePull, type FakeRepo, NOW } from '../tests/fakeGitHub.ts';
import { must } from '../tests/must.ts';
import { demoAsk } from './demoAsk.ts';
import { demoClone } from './demoClone.ts';
import { costTable, demoCosts } from './demoCosts.ts';
import { demoDeploys, demoLog, demoUptime } from './demoWatch.ts';

type Kind = { mark: string; does: string; file: string; branch: string };

const KINDS: readonly Kind[] = [
  { mark: '✨', does: '足す', file: 'src/feature.ts', branch: 'feat' },
  { mark: '🐛', does: '直す', file: 'src/fix.ts', branch: 'fix' },
  { mark: '♻️', does: '整える', file: 'src/core.ts', branch: 'claude/refactor' },
  { mark: '📝', does: '説明する', file: 'docs/guide.md', branch: 'docs' },
  { mark: '✅', does: '試す', file: 'tests/flow.test.ts', branch: 'codex/tests' },
];
const THINGS = ['検索', '一覧', '設定', '通知', '支払い', 'ログイン', '画像', '表'];
const LABELS = ['バグ', '要望', '質問', '文書'];
/** 開いたままの PR に持たせる、マージできるかと、頼んだレビュー */
const HELD = [
  { mergeable: 'dirty' },
  { mergeable: 'blocked', more: { requested_reviewers: [{ login: 'ben' }] } },
  { mergeable: 'clean' },
  { mergeable: 'blocked', draft: true },
];
const STEPS = ['型の検査', '試験', '整形'];

/** 0 以上 1 未満の、いつも同じ並びの数 */
function numbers(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 48_271) % 2_147_483_647;
    return state / 2_147_483_647;
  };
}

/** Issue と、その返事。半分くらいは閉じていて、返事の無いものも混ぜる */
function talks(next: () => number, count: number, days: number): Record<string, object[]> {
  const issues = Array.from({ length: count }, (_, i) => {
    const opened = next() * days * 24;
    const took = next() ** 2 * 200;
    const closed = opened > took && next() < 0.7 ? opened - took : null;
    const replied = next() < 0.6 ? opened - Math.min(took, opened) * next() : null;
    return { number: 1000 + i, opened, closed, replied, label: LABELS[Math.floor(next() * 5)] };
  }).toSorted((a, b) => a.opened - b.opened);
  return {
    issues: issues.map(({ number, opened, closed, replied, label }) => ({
      number,
      title: `${THINGS[number % THINGS.length]}について`,
      state: closed === null ? 'open' : 'closed',
      state_reason: closed === null ? null : number % 6 === 0 ? 'not_planned' : 'completed',
      created_at: ago(opened),
      updated_at: ago(closed ?? replied ?? opened),
      closed_at: closed === null ? null : ago(closed),
      user: { login: 'visitor', type: 'User' },
      author_association: 'NONE',
      labels: label === undefined ? [] : [{ name: label }],
      comments: replied === null ? 0 : 1,
    })),
    'issues/comments': issues
      .flatMap(({ number, replied }) => (replied === null ? [] : [{ number, replied }]))
      .toSorted((a, b) => a.replied - b.replied)
      .map(({ number, replied }) => ({
        id: number,
        user: { login: 'someone', type: 'User' },
        created_at: ago(replied),
        issue_url: `https://api.github.com/issues/${number}`,
      })),
  };
}

/** days 日のあいだに count 個の PR が入るリポジトリ。broken は CI が落ちる割合 */
function repo(seed: number, count: number, days: number, broken: number): FakeRepo {
  const next = numbers(seed);
  const pick = <T>(from: readonly T[]): T => must(from[Math.floor(next() * from.length)]);
  const pulls = Array.from({ length: count }, (_, i): FakePull => {
    const kind = pick(KINDS);
    const opened = ((count - i) / count) * days * 24;
    const took = 0.3 + next() ** 3 * 30;
    const fails = next() < broken;
    const minutes = 4 + Math.round(next() * 8);
    const lines = 5 + Math.round(next() ** 2 * 600);
    const active = 120 + Math.round(next() * 3000);
    const byAi = next() < 0.7;
    // 8 本に 1 本は、開いたまま残す。前からの PR の数字が変わらないように、乱数は引かない
    const held = i % 8 === 5 ? HELD[Math.floor(i / 8) % HELD.length] : undefined;
    return {
      title: `${kind.mark} ${pick(THINGS)}を${kind.does}`,
      opened,
      ...(held ?? (opened > took ? { merged: opened - took } : {})),
      branch: `${kind.branch}-${i + 1}`,
      files: [
        { filename: kind.file, additions: lines, deletions: Math.round(lines * next()) },
        ...(next() < 0.5 ? [{ filename: 'tests/more.test.ts', additions: 30, deletions: 2 }] : []),
      ],
      message: byAi
        ? `直す\n\nAI-Work: tool=claude-code; model=claude-opus-5-6; active=${active}s`
        : '直す',
      main: next() < broken / 4 ? 'failure' : 'success',
      tries: [
        ...(fails
          ? [{ commit: 0, conclusion: 'failure' as const, step: pick(STEPS), minutes }]
          : []),
        { commit: 0, conclusion: 'success', minutes },
      ],
    };
  });
  return {
    pulls,
    releases: Array.from({ length: Math.ceil(days / 4) }, (_, i) => i * 96 + 5),
    artifacts: Array.from({ length: days }, (_, i) => ({
      id: i + 1,
      name: 'dist',
      // 新しいほど大きい
      size_in_bytes: Math.round(240_000 + (days - i) * 3000 + next() * 4000),
      created_at: ago(i * 24 + 3),
      workflow_run: { id: i + 1, head_branch: 'main' },
    })),
    more: talks(numbers(seed + 1), Math.ceil(count / 2), days),
  };
}

/** ファイルの節も見せるもの。ほかは、クローンが無いときの形になる */
const SHOP = 'demo/shop';
const shop = repo(11, 90, 28, 0.35);
const REPOS = {
  [SHOP]: { ...shop, more: { ...shop.more, ...demoDeploys(NOW) } },
  'demo/api': repo(23, 60, 28, 0.2),
  'demo/docs': repo(37, 25, 28, 0.05),
};

const EVENTS = [
  { day: '2026-05-28', title: 'レビューの決まりを変えた' },
  { day: '2026-06-03', title: 'AI ツールを入れた', repo: SHOP },
];

const WATCHES: NonNullable<Config['watch']> = [
  {
    title: 'AI の費用',
    query: { table: 'file:costs', measure: { how: 'sum', column: 'cost' } },
    over: 5000,
  },
  {
    title: 'ワークフローごとの CI の時間（中央値）',
    query: { table: 'ci-runs', measure: { how: 'median', column: 'minutes' }, by: 'workflow' },
    over: 8,
  },
];

async function make(out: string, repos: readonly string[], config: Partial<Config>) {
  const cache = await mkdtemp(join(tmpdir(), 'sodatsu-demo-'));
  try {
    const { api } = fakeGitHub(REPOS);
    const clone = join(cache, 'clone');
    await demoClone(clone, NOW, 28);
    const uptime = join(cache, 'uptime.jsonl');
    await demoUptime(uptime, NOW, 28);
    const costs = join(cache, 'costs.csv');
    await demoCosts(costs, NOW, 28);
    const own = repos.map((name) =>
      name === SHOP ? { repo: name, clone, files: { uptime }, tables: [costTable(costs)] } : name,
    );
    const report = await build(
      { repos: own, tz: 9, events: EVENTS, ...config },
      { api, now: NOW, cache, download: demoLog, ask: demoAsk },
    );
    // 落ちた指標があっても、画面には出る。気づけるように止める
    if (report.failures.length > 0)
      throw new Error(report.failures.map((f) => `${f.plugin}: ${f.error}`).join('\n'));
    await write(report, out);
  } finally {
    await rm(cache, { recursive: true, force: true });
  }
}

/** 内側向けと公開向けを書き出す */
export async function demo(out: string): Promise<void> {
  const all = standard({ with: 'all' });
  // 公開向けは内側向けのフォルダの中に置くので、後に書く
  await make(out, Object.keys(REPOS), { audience: 'internal', plugins: all, watch: WATCHES });
  await make(join(out, 'public'), ['demo/shop'], { audience: 'public' });
}

if (import.meta.main) {
  const [out] = process.argv.slice(2);
  if (out === undefined) throw new Error('使い方: bun scripts/demo.ts <フォルダ>');
  await rm(out, { recursive: true, force: true });
  await demo(out);
  console.log(`${join(out, 'index.html')} に書いた`);
}
