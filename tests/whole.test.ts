/** 全部の指標を出したレポートを、まとめて確かめる。1 つずつの指標の試験では見えない所。 */
import { expect, test } from 'bun:test';

import { answer } from '../src/bi/answer.ts';
import { readQuery } from '../src/bi/readQuery.ts';
import { build, standard } from '../src/index.ts';
import { numbersOf } from '../src/view/metrics.ts';
import { termOf } from '../src/view/term.ts';
import { write } from '../src/write.ts';
import { ago, fakeGitHub, type FakePull, type FakeRepo, NOW } from './fakeGitHub.ts';
import { must } from './must.ts';
import { contents } from './run.ts';
import { temp } from './temp.ts';

const pulls = Array.from({ length: 40 }, (_, i): FakePull => {
  const opened = (40 - i) * 12 + 2;
  const failed = i % 3 === 0;
  return {
    title: `✨ HIMITSU-title ${i}`,
    body: 'HIMITSU-body',
    author: 'HIMITSU-author',
    branch: `HIMITSU-branch-${i}`,
    message: 'HIMITSU-message',
    opened,
    ...(i % 7 === 3
      ? { more: { requested_reviewers: [{ login: 'HIMITSU-reviewer' }] } }
      : { merged: opened - 1 - (i % 5) }),
    files: [{ filename: 'src/a.ts', additions: 10 * i, deletions: 3 }],
    main: i % 9 === 0 ? 'failure' : 'success',
    tries: [
      { commit: 0, conclusion: failed ? 'failure' : 'success', minutes: 5 + (i % 4) },
      ...(failed ? [{ commit: 0, conclusion: 'success' as const, minutes: 6 }] : []),
    ],
  };
});
const issue = {
  number: 1000,
  title: 'HIMITSU-issue',
  state: 'open',
  created_at: ago(90),
  updated_at: ago(80),
  user: { login: 'HIMITSU-visitor', type: 'User' },
  assignees: [{ login: 'HIMITSU-assignee' }],
  author_association: 'NONE',
  labels: [],
  comments: 0,
};
const repo: FakeRepo = { pulls, releases: [5, 100], more: { issues: [issue] } };
const log = (): Promise<Uint8Array> =>
  Promise.resolve(Buffer.from('##[group]Run x\n##[endgroup]\n(fail) HIMITSU-log\n'));

const make = async (audience: 'public' | 'internal', names: readonly string[]) =>
  build(
    { audience, repos: names, plugins: standard({ with: 'all', without: ['authors'] }) },
    {
      api: fakeGitHub(Object.fromEntries(names.map((name) => [name, repo]))).api,
      now: NOW,
      cache: await temp(),
      download: log,
    },
  );

test('公開のレポートには、全部の指標を出しても、題名、本文、人、ブランチ、ログ、表が入らない', async () => {
  const report = await make('public', ['acme/web', 'acme/api']);
  expect(report.failures).toEqual([]);
  const out = await temp();
  await write(report, out);
  const text = await contents(out);
  const found = text.match(/HIMITSU-\w+/gu) ?? [];
  expect([...new Set(found)]).toEqual([]);
  const screens = [report.overview, ...report.pages].map((page) => must(must(page).screen));
  expect(screens.map(({ rows, tables }) => [rows, tables])).toEqual(screens.map(() => [null, []]));
});

test('内側のレポートには、題名とログが入る。上の試験が、何も無いから通るのではない', async () => {
  const report = await make('internal', ['acme/web']);
  const out = await temp();
  await write(report, out);
  const text = await contents(out);
  expect(text).toContain('HIMITSU-title');
  expect(text).toContain('HIMITSU-log');
});

test('表から数えた数字が、概要と付いてくるボードの数字と同じになる', async () => {
  const report = await make('internal', ['acme/web', 'acme/api']);
  const { rows, tables, tz } = must(must(report.overview).screen);
  const merged = { table: 'pulls', time: 'merged' };
  const queries = {
    merged: {
      ...merged,
      measure: { how: 'count' },
      filters: [{ column: 'state', is: 'eq', value: '入った' }],
    },
    wait: { ...merged, measure: { how: 'median', column: 'wait' } },
    lines: { ...merged, measure: { how: 'median', column: 'lines' } },
    firstPass: { ...merged, measure: { how: 'share', column: 'first' } },
    mainFail: {
      table: 'ci-runs',
      measure: { how: 'share', column: 'fell' },
      filters: [{ column: 'event', is: 'eq', value: 'push' }],
    },
  };
  [72, 168, 336].forEach((hours) => {
    const term = termOf(NOW, hours);
    const shown = numbersOf(must(rows), term);
    const counted = Object.entries(queries).map(([id, query]) => [
      id,
      answer(tables, readQuery(query), { term, tz }).series[0]?.values[0],
    ]);
    const { merged: count, wait, lines, firstPass, mainFail } = shown;
    const all = { merged: count, wait, lines, firstPass, mainFail };
    expect(counted).toEqual(Object.entries(all).map(([id, { last }]) => [id, last.value]));
    expect(count.last.value).toBeGreaterThan(0);
  });
});
