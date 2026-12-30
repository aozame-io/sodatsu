/** 指標 1 つだけのページを作り、中を見る */
import { expect } from 'bun:test';

import type { Api, Graph } from '../src/github/client.ts';
import { build, type Config, type Page, type Panel, type Plugin } from '../src/index.ts';
import { fakeGitHub, type FakeRepo, NOW } from './fakeGitHub.ts';
import { must } from './must.ts';
import { temp } from './temp.ts';

/** extra は、にせの GitHub に無い道の答え */
export async function page(
  repo: FakeRepo,
  plugin: Plugin,
  extra: Record<string, unknown> = {},
  config: Partial<Config> = {},
  graph?: Graph,
): Promise<Page> {
  const cache = await temp();
  const { api } = fakeGitHub({ 'acme/web': repo });
  const wrapped: Api = async (path) => {
    const at = path.replace('repos/acme/web/', '').replace(/\?.*$/u, '');
    // にせの GitHub が知らない一覧は、空で答える
    if (/^(?:tags|milestones|issues\/events|pulls\/\d+\/reviews)$/u.test(at) && !(at in extra))
      return [];
    return at in extra ? extra[at] : api(path);
  };
  const report = await build(
    { repos: ['acme/web'], plugins: [plugin], audience: 'internal', ...config },
    { api: wrapped, now: NOW, cache, ...(graph === undefined ? {} : { graph }) },
  );
  expect(report.failures).toEqual([]);
  return report.pages[0] as Page;
}
export const panelsOf = (got: Page): readonly Panel[] => got.sections[0]?.panels ?? [];
export function stat(got: Page, label: string): string | number | null | undefined {
  const found = panelsOf(got).find((p) => p.type === 'stat' && p.label === label);
  return found?.type === 'stat' ? found.value : undefined;
}
export function rows(got: Page, title: string): readonly (readonly (string | number | null)[])[] {
  const found = panelsOf(got).find((p) => p.type === 'table' && p.title.startsWith(title));
  return found?.type === 'table' ? found.rows : [];
}
/** 表の行を、列の id を名前にして読む */
export function table(got: Page, id: string): Record<string, unknown>[] {
  const found = must(got.tables.find((one) => one.id === id));
  return found.rows.map((row) =>
    Object.fromEntries(found.columns.map((column, i) => [column.id, row[i]])),
  );
}
