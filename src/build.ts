/** 設定からレポートの中身を組む。ファイルには書かない。 */
import { cut, joined, type Table } from './bi/table.ts';
import { readOwnTables } from './data/ownTables.ts';
import { messageOf, UsageError } from './errors.ts';
import { RateLimitError } from './github/client.ts';
import { worked, loose, missing } from './notes.ts';
import { type Config, type BuildOptions, open, limited } from './open.ts';
import { lackOf, type Period, periodOf, startOf } from './period.ts';
import { OTHER, type Panel, type ViewContext } from './plugin.ts';
import { isStandard, standard } from './plugins/index.ts';
import type { Page, Report, Section } from './report.ts';
import { pickBucket } from './time.ts';
import { fill, saidBy, type Variant, variantsOf } from './variants.ts';
import { eventsFor } from './view/events.ts';
import { mergeRows } from './view/merge.ts';
import { type Rows, rowsOf } from './view/rows.ts';
import { choicesOf, screenOf, windowsOf } from './view/screen.ts';
import { type Choices, readView, type View, type ViewConfig } from './view/view.ts';

function viewFrom(name: 'view' | 'overview', given: ViewConfig, able: Choices): View {
  try {
    return readView(given, able);
  } catch (error) {
    throw new UsageError(`設定の ${name} が読めない。${messageOf(error)}`);
  }
}
const emptyPage = (repo: string | null, lack: string, variants: Variant[]): Page => ({
  lack,
  variants,
  repo,
  findings: [],
  sections: [],
  notes: [],
  screen: null,
  tables: [],
});
/** start は、最初の PR を開いた時刻。PR が無ければ null */
const lackFrom =
  (start: number | null) =>
  ({ prev, tz, label }: Period): string =>
    start === null ? '' : lackOf(prev, startOf(start, tz), tz, `その前の${label}`);
/** 期間ごとの「変わった所」。画面は、選んだ長さのものを出す */
const allSaid = ({ findings, variants }: Page, hours: number) => ({
  [hours]: findings,
  ...Object.fromEntries(variants.map((variant) => [variant.hours, variant.findings])),
});
/** まとめの「変わった所」と、比べなかった訳。リポジトリごとのものから作る */
function gathered(
  lack: string,
  pages: readonly Pick<Page, 'repo' | 'findings' | 'lack'>[],
  label: string,
): Pick<Page, 'findings' | 'lack'> {
  const short = pages.filter((page) => page.lack !== '').map(({ repo }) => repo);
  return {
    findings: pages.flatMap(({ repo, findings }) =>
      findings
        .filter(({ tone }) => tone !== 'thin')
        .map((finding) => (repo === null ? finding : { ...finding, repo })),
    ),
    lack:
      lack !== '' || short.length === 0
        ? lack
        : `${short.join('、')} は、その前の${label}のデータがそろっていないので、まだ比べられない。`,
  };
}
/** 2 つのプラグインが同じ id の表を出すと、パネルがどちらを指すか決まらない */
function addTables(page: Page, tables: readonly Table[]): void {
  const twice = tables.find(({ id }) => page.tables.some((one) => one.id === id));
  if (twice !== undefined) throw new Error(`「${twice.id}」という表は、もうある`);
  page.tables.push(...tables.map(cut));
}
/** 並べただけのもの（report）のほかに、出す見せ方があるか */
const touched = ({ pages }: View): boolean => pages.some((id) => id !== 'report');

export async function build(config: Config, options: BuildOptions): Promise<Report> {
  const plugins = config.plugins ?? standard();
  const { repos, now, audience, at } = await open(config, options);

  const able = plugins.filter((p) => audience === 'internal' || p.internal !== true);
  const used = able.filter(
    (p) => audience === 'internal' || isStandard(p) || config.publish?.includes(p.name) === true,
  );
  const dropped = able.filter((p) => !used.includes(p)).map((p) => p.name);

  // 書き間違いは、GitHub の長い読み込みの前に伝える
  const files =
    audience === 'internal'
      ? await Promise.all(
          repos.map(({ options: { tables = [] } }, i) =>
            readOwnTables(tables, config.tz ?? 0, `repos の ${i + 1} 番目`),
          ),
        )
      : [];

  const created: number[] = [];
  /** リポジトリごとの、最初の PR を開いた時刻。PR が無ければ null */
  const starts: (number | null)[] = [];
  // oxlint-disable-next-line no-restricted-syntax -- 1 つずつ読む。読めなければ、何番目かを伝えて止まる
  for (const [i, repo] of repos.entries()) {
    // oxlint-disable-next-line no-await-in-loop -- 上と同じ
    const pulls = await repo.pulls().catch((error: unknown) => {
      if (error instanceof RateLimitError) throw limited(at(error));
      const why = repo.data
        .coverage()
        .find(({ data }) => data === 'pulls')
        ?.gaps.at(-1)?.text;
      throw new UsageError(`repos の ${i + 1} 番目の PR を読めない。${why ?? ''}`);
    });
    pulls.forEach((pr) => {
      created.push(pr.created);
    });
    starts.push(pulls.length === 0 ? null : Math.min(...pulls.map((pr) => pr.created)));
  }
  // PR を使わない開発なら、コミットで期間を決める。読めなかったことは、注意に出る
  if (created.length === 0) {
    const commits = await Promise.all(repos.map((repo) => repo.data.commits().catch(() => [])));
    commits.flat().forEach(({ committedAt }) => {
      created.push(committedAt ?? now);
    });
  }
  const first = created.reduce((a, b) => Math.min(a, b), now);
  const period = periodOf(now, config.tz ?? 0, config.bucket ?? pickBucket(first, now));

  const choices = choicesOf(
    period,
    audience === 'internal',
    used.map(({ name }) => name),
    first,
  );
  const view = viewFrom('view', config.view ?? {}, choices);
  const { panels: _, ...shared } = config.view ?? {};
  const together: ViewConfig = { ...shared, ...config.overview };
  const both = viewFrom('overview', together, { ...choices, many: true });

  const failures: Report['failures'] = [];
  const comparing = repos.length > 1 && touched(both);
  const lengths = [view, both]
    .filter(touched)
    .flatMap((one) => windowsOf(period, one, choices))
    .filter((hours, i, all) => hours !== choices.hours && all.indexOf(hours) === i);
  const pageOf = (repo: string | null, start: number | null): Page => {
    const lackIn = lackFrom(start);
    return emptyPage(repo, lackIn(period), variantsOf(lengths, period, lackIn));
  };
  const pages = repos.map((repo, i) => pageOf(repo.name, starts[i] ?? null));
  const overview =
    repos.length > 1 ? pageOf(null, starts.every((start) => start === null) ? null : first) : null;

  pages.forEach((page, i) => {
    addTables(page, files[i]?.tables ?? []);
    page.notes.push(...(files[i]?.notes ?? []));
  });

  // oxlint-disable-next-line no-restricted-syntax -- 1 つずつ集める。前の指標が読んだものを使い回し、API を一度に呼びすぎない
  for (const plugin of used) {
    const section = (panels: readonly Panel[], failed = false): Section => ({
      plugin: plugin.name,
      title: plugin.title ?? plugin.name,
      icon: plugin.icon ?? null,
      group: plugin.group ?? OTHER,
      lead: plugin.lead ?? '',
      follows: plugin.follows,
      panels,
      failed,
    });
    const fail = (error: unknown): void => {
      failures.push({ plugin: plugin.name, error: String(error) });
    };
    const all: { repo: string; data: unknown }[] = [];
    // oxlint-disable-next-line no-restricted-syntax -- 上と同じ
    for (const [i, repo] of repos.entries()) {
      const target = pages[i];
      if (target === undefined) continue;
      const context: ViewContext = { repo: { name: repo.name, branch: repo.branch }, period };
      try {
        // oxlint-disable-next-line no-await-in-loop -- 上と同じ
        const data: unknown = await plugin.collect({ repo, period });
        const panels = plugin.panels?.(data, context) ?? [];
        if (panels.length > 0) target.sections.push(section(panels));
        target.findings.push(...saidBy(plugin, data, context, target.lack));
        fill(target.variants, plugin, data, context);
        if (choices.rows) addTables(target, plugin.tables?.(data, context) ?? []);
        all.push({ repo: repo.name, data });
      } catch (error) {
        // 残りの指標も同じ所で落ちる。欠けだらけのレポートを書かずに止まる
        if (error instanceof RateLimitError) throw limited(at(error));
        fail(error);
        target.sections.push(section([], true));
      }
    }
    if (overview === null || plugin.overview === undefined) continue;
    try {
      // 欠けたまま「全体」を出すと、正しい合計に見えてしまう
      const panels = all.length === repos.length ? plugin.overview(all, { period }) : null;
      if (panels === null) overview.sections.push({ ...section([], true), lead: '' });
      else if (panels.length > 0) overview.sections.push({ ...section(panels), lead: '' });
      if (panels !== null && plugin.follows === 'term')
        overview.variants.forEach((variant) => {
          variant.panels[plugin.name] = plugin.overview?.(all, { period: variant.period }) ?? [];
        });
    } catch (error) {
      fail(error);
      overview.sections.push({ ...section([], true), lead: '' });
    }
  }

  // oxlint-disable-next-line no-restricted-syntax -- 1 つずつ読み、API を一度に呼びすぎない
  for (const [i, repo] of repos.entries())
    pages[i]?.notes.push(
      ...worked(repo, audience),
      ...repo.notes,
      // oxlint-disable-next-line no-await-in-loop -- 上と同じ
      ...(await loose(repo)),
      ...missing(repo.data.coverage()),
    );
  const read: Rows[] = [];
  if (touched(view) || comparing)
    // oxlint-disable-next-line no-restricted-syntax -- 1 つずつ読み、API を一度に呼びすぎない
    for (const [i, repo] of repos.entries()) {
      const target = pages[i];
      if (target === undefined) continue;
      try {
        // oxlint-disable-next-line no-await-in-loop -- 上と同じ
        const rows = await rowsOf(repo, now, period.tz, choices.rows);
        read.push(rows);
        if (!touched(view)) continue;
        const { sections, notes } = target;
        const own = { ...choices, shown: sections.map(({ plugin }) => plugin) };
        target.screen = screenOf(
          rows,
          period,
          readView(config.view ?? {}, own),
          own,
          allSaid(target, choices.hours),
          sections,
          notes.length,
          [],
          target.tables,
        );
      } catch (error) {
        if (error instanceof RateLimitError) throw limited(at(error));
        target.notes.push('PR か CI を読めなかったので、全部の指標だけを出している。');
      }
    }
  if (overview !== null && comparing) {
    if (read.length < pages.length)
      overview.notes.push(
        'PR か CI を読めなかったリポジトリがあるので、全部の指標だけを出している。',
      );
    else {
      const own = { ...choices, many: true, shown: overview.sections.map(({ plugin }) => plugin) };
      const whole = readView(together, own);
      const members = read.flatMap((rows, i) => {
        const target = pages[i];
        if (target === undefined) return [];
        const { sections, notes, repo } = target;
        const single = { ...choices, rows: false, shown: sections.map(({ plugin }) => plugin) };
        const shown = screenOf(
          rows,
          period,
          whole,
          single,
          allSaid(target, choices.hours),
          sections,
          notes.length,
        );
        return [{ ...shown, repo: repo ?? '' }];
      });
      overview.screen = screenOf(
        mergeRows(read),
        period,
        whole,
        own,
        {},
        overview.sections,
        overview.notes.length,
        members,
        joined(pages.map(({ repo, tables }) => ({ repo: repo ?? '', tables }))),
      );
    }
  }
  if (overview !== null) {
    Object.assign(overview, gathered(overview.lack, pages, period.label));
    overview.variants.forEach((variant, i) => {
      const own = pages.flatMap(({ repo, variants }) => {
        const found = variants[i];
        return found === undefined ? [] : [{ repo, findings: found.findings, lack: found.lack }];
      });
      Object.assign(variant, gathered(variant.lack, own, variant.period.label));
    });
  }
  if (audience === 'internal')
    [...pages, ...(overview === null ? [] : [overview])].forEach(({ repo, screen }) => {
      const events = eventsFor(config.events ?? [], repo);
      if (screen !== null && events.length > 0) screen.events = events;
    });
  await Promise.all(repos.map((repo) => repo.data.finish()));
  return { audience, period, overview, pages, dropped, failures, digest: config.digest ?? {} };
}
