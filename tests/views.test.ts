import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { FlagIcon } from '@soroe/icons/preact';

import { redMinutes, rowsBy } from '../src/client/timeline.tsx';
import { LIMITS } from '../src/findings.ts';
import { build, type Config, definePlugin, GROUPS, standard, write } from '../src/index.ts';
import { keysOf } from '../src/keys.ts';
import { periodOf } from '../src/period.ts';
import { HOUR } from '../src/time.ts';
import { mergeRows, rowsIn } from '../src/view/merge.ts';
import { compare, compareAll, metricOf, METRICS, partsOf, titleOf } from '../src/view/metrics.ts';
import { ROLES } from '../src/view/roles.ts';
import type { PullRow, Rows } from '../src/view/rows.ts';
import { choicesOf, screenOf } from '../src/view/screen.ts';
import { themesOf } from '../src/view/themes.ts';
import { readView, type View, viewText } from '../src/view/view.ts';
import { ago, fakeGitHub, type FakePull, NOW as FAKE_NOW } from './fakeGitHub.ts';
import { must } from './must.ts';

const NOW = Date.UTC(2026, 0, 10, 12, 30);
const pull = (number: number, hoursAgo: number, more: Partial<PullRow> = {}): PullRow => {
  const merged = NOW - hoursAgo * HOUR;
  return {
    id: number,
    repo: 'acme/web',
    number,
    title: `PR ${number}`,
    viewpoint: '機能',
    weight: '小',
    lines: 100,
    files: 1,
    firstCommit: null,
    created: merged - HOUR,
    merged,
    released: null,
    wait: 60,
    fails: 0,
    brokeMain: null,
    firstPass: true,
    ...more,
  };
};
const rowsOf = (more: Partial<Rows>): Rows => ({
  repo: 'acme/web',
  branch: 'main',
  now: NOW,
  tz: 0,
  first: NOW - 48 * HOUR,
  pulls: [],
  pullRuns: [],
  mainRuns: [],
  red: [],
  releases: [],
  direct: [],
  ...more,
});

const period = periodOf(NOW, 0, 'hour');
const choices = choicesOf(period, true, ['output']);
const screen = (rows: Rows) => screenOf(rows, period, readView({}, choices), choices, [], [], 0);

describe('画面の数字', () => {
  // 直近は 12 本で待ち 90 分、その前は 12 本で 60 分
  const rows = screen(
    rowsOf({
      pulls: Array.from({ length: 24 }, (_, i) =>
        i < 12 ? pull(i + 1, i + 0.5, { wait: 90 }) : pull(i + 1, i + 24.5),
      ),
    }),
  );

  test('しきい値を変えると、同じ数字でも「変わった」になったりならなかったりする', () => {
    expect(compare(rows, metricOf('wait'), 24, LIMITS).finding?.tone).toBe('bad');
    expect(compare(rows, metricOf('wait'), 24, { ...LIMITS, ratio: 1.6 }).finding).toBeNull();
    expect(compare(rows, metricOf('wait'), 24, { ...LIMITS, count: 13 }).finding?.tone).toBe(
      'thin',
    );
  });

  test('悪くなったものを先に並べる', () => {
    expect(compareAll(rows, 24, LIMITS)[0]?.metric.id).toBe('wait');
  });

  test('棒の本数を足すと、直近とその前の数になる', () => {
    const { last, prev } = compare(rows, metricOf('merged'), 24, LIMITS);
    const bars = rows.numbers['24']?.merged.bars ?? [];
    const count = (from: number): number =>
      bars.slice(from, from + partsOf(24)).reduce((s, b) => s + b.count, 0);
    expect([count(0), count(partsOf(24))]).toEqual([prev.count, last.count]);
  });
});

test('時間の行: 赤い区間は時間の境目で切り、今より先には延ばさない', () => {
  const from = Date.UTC(2026, 0, 10, 10, 40);
  const hours = rowsBy(
    rowsOf({ first: from, red: [{ repo: 'acme/web', from, to: null }], pulls: [pull(1, 1)] }),
    'hour',
  );
  expect(hours.map((h) => h.red.map((r) => (r.to - r.from) / 60_000))).toEqual([[30], [60], [20]]);
  expect(hours.map((h) => h.pulls.length)).toEqual([0, 1, 0]);
});

test('長いリポジトリでは、1 日を 1 行にする', () => {
  const days = rowsBy(rowsOf({ first: NOW - 48 * HOUR, pulls: [pull(1, 1), pull(2, 30)] }), 'day');
  expect(days.map((d) => d.pulls.map(({ number }) => number))).toEqual([[1], [2], []]);
});

describe('設定の view', () => {
  test('省いたものは既定になる。パネルは名前だけでもよい', () => {
    expect(readView({ panels: ['wait', 'report:output'] }, choices)).toEqual({
      pages: ['digest', 'board', 'timeline', 'explore', 'report'],
      role: null,
      hours: 24,
      limits: LIMITS,
      goals: {},
      panels: [{ id: 'wait' }, { id: 'report:output' }],
    });
  });

  test('立場を選ぶと、最初のパネルが決まる。自分で書いたパネルがあれば、そちらを使う', () => {
    const all = { ...choices, plugins: ['ci-falls', 'ai-work'], shown: ['ci-falls'] };
    const ids = (input: object, from = all) => readView(input, from).panels.map(({ id }) => id);
    expect(ids({ role: 'solo' })).toContain('report:ci-falls');
    // 使っていない指標は節ごと出ないので、最初の形にも入れない
    expect(ids({ role: 'solo' })).not.toContain('report:ai-work');
    expect(ids({ role: 'solo', panels: ['wait'] })).toEqual(['wait']);
    // PR の題名が要るものは、公開向けには入れない
    expect(ids({ role: 'solo' })).toContain('falls');
    expect(ids({ role: 'solo' }, { ...all, rows: false })).not.toContain('falls');
  });

  test('どの立場の形も、付いてくる指標だけで組める', () => {
    const names = standard({ with: 'all' }).map(({ name }) => name);
    const all = { ...choices, plugins: names, shown: names };
    keysOf(ROLES).forEach((id) => {
      const { role, panels } = readView({ role: id }, all);
      expect(role).toBe(id);
      expect(panels).toEqual([...ROLES[id].panels]);
    });
  });

  test('付いてくる指標は、どれもアイコンと、決まった分類を持つ', () => {
    const lost = standard({ with: 'all' }).filter(
      ({ icon, group }) =>
        icon === undefined || !(GROUPS as readonly (string | undefined)[]).includes(group),
    );
    expect(lost.map(({ name }) => name)).toEqual([]);
  });

  test('画面から写した文を貼ると、同じ形になる', () => {
    const view = readView(
      { hours: 12, goals: { wait: 30 }, pages: ['board'], panels: [] },
      choices,
    );
    expect(readView(JSON.parse(viewText(view)), choices)).toEqual(view);
  });

  test.each([
    [{ hours: 0 }, 'hours は'],
    [{ panels: ['speed'] }, '「speed」は無い'],
    [{ panels: ['report:nothing'] }, '「report:nothing」は無い'],
    [{ panels: ['wait', 'wait'] }, '「wait」が 2 つある'],
    [{ panels: [{ id: 'wait', width: 5 }] }, 'width は 1 から 4'],
    [{ pages: [] }, 'pages が空'],
    [{ goals: { speed: 1 } }, '「speed」という設定は無い'],
    [{ limits: { ratio: 0 } }, 'ratio は'],
    [{ role: 'boss' }, 'role「boss」は無い。あるもの: solo'],
    [{ window: 24 }, '「window」という設定は無い'],
    [[], '{ } で囲む'],
  ])('間違いを文で返す: %j', (input, message) => {
    expect(() => readView(input, choices)).toThrow(message);
  });

  test('画面では、数字の用意がある長さだけを選べる', () => {
    const { choices: made } = screen(rowsOf({}));
    expect(readView({ hours: 12 }, made).hours).toBe(12);
    expect(() => readView({ hours: 13 }, made)).toThrow('6、12、24、36 のどれか');
  });
});

describe('「めくる」の並べ方', () => {
  // 直近だけ待ちが長く、行が多く、CI が落ちている
  const pulls = Array.from({ length: 24 }, (_, i) =>
    pull(
      i,
      i < 12 ? 1 + i : 25 + i,
      i < 12 ? { wait: 300, lines: 500, firstPass: i > 1 } : { wait: 20, firstPass: true },
    ),
  );
  const from = (own: Partial<View> = {}) => {
    const made = screenOf(
      rowsOf({ pulls }),
      period,
      readView({}, choices),
      choices,
      [
        { tone: 'neutral', text: '自作の気づき。', plugin: 'mine' },
        { tone: 'neutral', text: '待ちの気づき。', plugin: 'stalls' },
      ],
      [
        { plugin: 'mine', group: '自分の分類' },
        { plugin: 'stalls', group: '速さ' },
      ],
      0,
    );
    return themesOf(made, { ...made.view, ...own });
  };

  test('同じ分類の変化は 1 枚にまとめ、悪くなったものがある分類を先に出す', () => {
    const { list, bad } = from();
    expect(list.map(({ group }) => group)).toEqual([
      '速さ',
      '量と大きさ',
      'CI と品質',
      '自分の分類',
    ]);
    expect(list[0]?.others.map(({ text }) => text)).toEqual(['待ちの気づき。']);
    expect(bad).toBe(3);
  });

  test('立場を選ぶと、その分類が先になる。出るものは変わらない', () => {
    const { list } = from({ role: 'ci' });
    expect(list[0]?.group).toBe('CI と品質');
    expect(list.map(({ group }) => group).toSorted()).toEqual(
      from()
        .list.map(({ group }) => group)
        .toSorted(),
    );
  });

  test('レポートと違う長さで比べているときは、レポートの気づきを混ぜない', () => {
    expect(from({ hours: 12 }).list.flatMap(({ others }) => others)).toEqual([]);
  });
});

describe('書き出したページ', () => {
  const made: string[] = [];
  afterAll(() => Promise.all(made.map((dir) => rm(dir, { recursive: true }))));
  const mine = definePlugin({
    name: 'mine',
    title: '自作の節',
    icon: FlagIcon,
    group: '自分の分類',
    collect: () => null,
    panels: () => [{ type: 'stat', label: '自作', value: 1 }],
    findings: () => [{ tone: 'neutral', text: '自作の気づき。' }],
  });
  const many = (from: number, opened: number, fails: boolean): FakePull[] =>
    Array.from({ length: 12 }, (_, i) => ({
      title: '✨ 秘密の題名',
      opened: from + i + opened,
      merged: from + i,
      main: 'success',
      ...(fails && i < 6 ? { ci: ['failure', 'success'] } : {}),
    }));
  const pulls = [...many(25, 0.5, false), ...many(1, 3.217, true)];
  async function page(config: Partial<Config>) {
    const dir = await mkdtemp(join(tmpdir(), 'sodatsu-'));
    made.push(dir);
    const { api } = fakeGitHub({ 'acme/web': { pulls } });
    const report = await build(
      { repos: ['acme/web'], ...config },
      { api, now: FAKE_NOW, cache: join(dir, 'cache') },
    );
    await write(report, join(dir, 'out'));
    return { report, html: await readFile(join(dir, 'out', 'index.html'), 'utf8') };
  }

  test('公開向けのページには、PR の題名も、1 本ごとの時刻も入らない', async () => {
    const { report, html } = await page({});
    expect(report.pages[0]?.screen?.view.pages).toEqual(['digest', 'board', 'report']);
    expect(report.pages[0]?.screen?.rows).toBeNull();
    expect(html).toContain('id="app"');
    expect(html).not.toContain('秘密の題名');
    // 棒の境目は、いまから 3 時間ごとなどの時刻で、PR の時刻ではない
    const times = pulls
      .flatMap((pr) => [pr.opened, pr.merged ?? 0].map((at) => Date.parse(ago(at))))
      .filter((time) => (FAKE_NOW - time) % (HOUR / 2) !== 0);
    expect(times.filter((time) => html.includes(String(time)))).toEqual([]);
  });

  test('公開向けの棒は、1 時間より細かくならない', async () => {
    const { report } = await page({});
    const steps = Object.values(report.pages[0]?.screen?.numbers ?? {}).flatMap(({ merged }) =>
      merged.bars.map(({ from, to }) => to - from),
    );
    expect(Math.min(...steps)).toBeGreaterThanOrEqual(HOUR);
    await expect(page({ view: { hours: 6 } })).rejects.toThrow('hours は 8 から');
  });

  test('公開向けでは、題名と時刻の要る見せ方を選ぶと止まる', async () => {
    await expect(page({ view: { pages: ['timeline'] } })).rejects.toThrow(
      '公開のレポートでは出せない',
    );
    await expect(page({ view: { panels: ['falls'] } })).rejects.toThrow(
      '公開のレポートでは出せない',
    );
  });

  test('内側向けには、1 本ずつの PR も渡す', async () => {
    const { report, html } = await page({ audience: 'internal' });
    expect(report.pages[0]?.screen?.rows?.pulls).toHaveLength(24);
    expect(html).toContain('秘密の題名');
  });

  test('report だけにすると、画面のプログラムを入れない', async () => {
    const { report, html } = await page({ view: { pages: ['report'] } });
    expect(report.pages[0]?.screen).toBeNull();
    expect(html).not.toContain('id="app"');
    expect(html).not.toContain('type="module"');
  });

  test('画面の「変わった所」は、レポートと同じ文になる。画面に無いものは、別に渡す', async () => {
    const { report } = await page({ audience: 'internal' });
    const { screen: shown, findings } = must(report.pages[0]);
    const own = METRICS.map((metric) => titleOf(metric, 'main'));
    const fromReport = findings.filter(({ text }) =>
      own.some((title) => text.startsWith(`${title}が、`)),
    );
    const fromScreen = compareAll(must(shown), 24, LIMITS).flatMap(({ metric, finding }) =>
      // 本数の増減は、レポートでは文にしない
      finding === null || finding.tone === 'thin' || metric.id === 'merged' ? [] : [finding],
    );
    const texts = (list: readonly { text: string }[]) => list.map(({ text }) => text).toSorted();
    expect(texts(fromScreen)).toEqual(texts(fromReport));
    expect(fromReport.length).toBeGreaterThanOrEqual(2);
  });

  test('自作のプラグインの「変わった所」と節も、画面で使える', async () => {
    const { report, html } = await page({
      plugins: [mine],
      publish: ['mine'],
      view: { panels: ['report:mine'] },
    });
    expect(report.pages[0]?.screen?.findings.map(({ text }) => text)).toEqual(['自作の気づき。']);
    expect(html).toContain('data-section="mine"');
    // アイコンは見出しに付く。JSON には関数も SVG も書かない
    expect(/<h2[^>]*><svg[^>]*>.*?自作の節<\/h2>/u.test(html)).toBe(true);
    expect(html).toContain('data-group="自分の分類"');
    expect(html).toContain('href="#section-mine"');
  });
});

test('画面の見た目と、レポートの見た目で、同じクラスの名前を使わない（同じページに両方入る）', async () => {
  const names = (css: string): Set<string> =>
    new Set([...css.matchAll(/\.([a-z][\w-]*)(?=[^{}]*\{)/gu)].map((found) => found[1] ?? ''));
  const read = (path: string) => readFile(join(import.meta.dirname, '..', path), 'utf8');
  const report =
    /const PAGE_CSS = `([\s\S]*?)`;/u.exec(await read('src/render/html.ts'))?.[1] ?? '';
  const app = names(await read('src/client/app.css'));
  expect(names(report).has('legend')).toBe(true);
  expect([...names(report)].filter((name) => app.has(name))).toEqual([]);
});

describe('まとめのページ', () => {
  const run = (hoursAgo: number, id: number | null, ok = true) => ({
    start: NOW - hoursAgo * HOUR,
    minutes: 5,
    ok,
    once: true,
    pull: id,
  });
  // どちらのリポジトリにも、1 番の PR がある
  const web = rowsOf({
    pulls: [pull(1, 1, { wait: 10 }), pull(7, 2, { wait: 20 })],
    pullRuns: [run(1, 1)],
    mainRuns: [run(1, 1, false)],
  });
  const api = rowsOf({
    repo: 'acme/api',
    branch: 'master',
    pulls: [pull(1, 3, { repo: 'acme/api', wait: 90, title: 'API' })],
    pullRuns: [run(3, 1)],
    mainRuns: [run(3, 1), run(4, null)],
    direct: [{ repo: 'acme/api', sha: 'd', title: '直す', at: NOW - 4 * HOUR, broke: null }],
  });

  test('番号が重なっても、CI の回を別のリポジトリの PR に付けない', () => {
    const all = mergeRows([web, api]);
    expect(new Set(all.pulls.map(({ id }) => id)).size).toBe(3);
    const titleOfRun = all.pullRuns.map(
      ({ pull: id }) => all.pulls.find((pr) => pr.id === id)?.repo,
    );
    expect(titleOfRun).toEqual(['acme/web', 'acme/api']);
    const failed = metricOf('mainFail').pulls(all, [NOW - 24 * HOUR, NOW]);
    expect(failed.map(({ pull: { repo, number } }) => [repo, number])).toEqual([['acme/web', 1]]);
    expect(all.branch).toBe('既定ブランチ');
  });

  test('全体の中央値は、元の PR から数え直す', () => {
    const all = mergeRows([web, api]);
    expect(metricOf('wait').of(all, [NOW - 24 * HOUR, NOW])).toEqual({ value: 20, count: 3 });
  });

  test('1 つのリポジトリだけを取り出すと、ほかのものは残らない', () => {
    const { pulls, pullRuns, direct } = rowsIn(mergeRows([web, api]), 'acme/web');
    expect(pulls.map(({ number }) => number)).toEqual([1, 7]);
    expect([pullRuns.length, direct.length]).toEqual([1, 0]);
  });

  test('同時に赤くても、赤い時間を二重に数えない', () => {
    const at = (minute: number): number => NOW + minute * 60_000;
    expect(
      redMinutes({
        red: [
          { from: at(20), to: at(50) },
          { from: at(0), to: at(30) },
          { from: at(5), to: at(10) },
        ],
      }),
    ).toBe(50);
  });

  test('最初のパネルは、リポジトリを比べる形になる。リポジトリのページでは選べない', () => {
    const many = { ...choices, many: true };
    expect(readView({}, many).panels.map(({ id }) => id)).toEqual([
      'changes',
      'firstPass:repos',
      'ciTime:repos',
      'wait:repos',
      'merged:repos',
    ]);
    expect(() => readView({ panels: ['wait:repos'] }, choices)).toThrow(
      'まとめのページ（設定の overview）',
    );
  });

  const make = async (config: Partial<Config>) => {
    const pulls = [{ title: 'ひみつの題名', opened: 6, merged: 5 }];
    const commits = [
      {
        sha: 'c1',
        parents: [{ sha: 'c0' }],
        commit: { message: 'ひみつの直し', author: { date: ago(2) }, committer: { date: ago(2) } },
      },
      {
        sha: 'c0',
        parents: [],
        commit: { message: '始め', author: { date: ago(9) }, committer: { date: ago(9) } },
      },
    ];
    const { api: read } = fakeGitHub({
      'acme/web': { pulls, more: { commits } },
      'acme/api': { pulls },
    });
    const dir = await mkdtemp(join(tmpdir(), 'sodatsu-overview-'));
    try {
      const report = await build(
        { repos: ['acme/web', 'acme/api'], plugins: standard({ without: ['direct'] }), ...config },
        { api: read, now: FAKE_NOW, cache: join(dir, 'cache') },
      );
      expect(report.failures).toEqual([]);
      await write(report, join(dir, 'out'));
      return { report, html: await readFile(join(dir, 'out', 'index.html'), 'utf8') };
    } finally {
      await rm(dir, { recursive: true });
    }
  };

  test('内側では、PR と直接入れた変更を合わせて渡し、リポジトリごとの数字も付ける', async () => {
    const { report, html } = await make({
      audience: 'internal',
      view: { hours: 12, panels: ['wait'] },
      overview: { goals: { wait: 5 } },
    });
    const made = report.overview?.screen;
    expect(made?.rows?.pulls.map(({ repo }) => repo)).toEqual(['acme/web', 'acme/api']);
    expect(made?.rows?.direct.map(({ title }) => title)).toEqual(['ひみつの直し']);
    expect(made?.members.map(({ repo, rows }) => [repo, rows])).toEqual([
      ['acme/web', null],
      ['acme/api', null],
    ]);
    // panels は引き継がず、ほかは view から引き継ぐ
    expect(made?.view).toMatchObject({ hours: 12, goals: { wait: 5 } });
    expect(made?.view.panels[0]?.id).toBe('changes');
    expect(html).toContain('acme--api.html');
  });

  test('公開では、題名をファイルに入れない', async () => {
    const { report, html } = await make({});
    expect(report.overview?.screen?.rows).toBeNull();
    expect(html).toContain('id="app"');
    expect(html).not.toContain('ひみつ');
  });

  test('まとめだけを、並べただけの 1 枚にできる', async () => {
    const { report } = await make({ overview: { pages: ['report'] } });
    expect(report.overview?.screen).toBeNull();
    expect(report.pages[0]?.screen).not.toBeNull();
    await expect(make({ overview: { pages: [] } })).rejects.toThrow('設定の overview が読めない');
  });
});
