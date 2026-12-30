import { expect, test } from 'bun:test';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { build, standard } from '../src/index.ts';
import { ago, fakeGitHub, NOW } from './fakeGitHub.ts';
import { must } from './must.ts';
import { temp } from './temp.ts';

async function make(audience: 'public' | 'internal') {
  const file = join(await temp(), 'uptime.jsonl');
  const rows = [5, 4, 3].map((hours) => ({ site: '表', at: ago(hours), ok: hours !== 4, ms: 90 }));
  await writeFile(file, rows.map((row) => JSON.stringify(row)).join('\n'));
  const { api } = fakeGitHub({
    'acme/web': {
      pulls: [
        {
          title: '足す',
          opened: 9,
          merged: 4,
          main: 'failure',
          tries: [
            { commit: 0, conclusion: 'failure', step: 'Run bun test' },
            { commit: 0, conclusion: 'success' },
          ],
        },
      ],
    },
  });
  const report = await build(
    {
      repos: [{ repo: 'acme/web', files: { uptime: file } }],
      audience,
      plugins: standard({ with: 'all' }),
    },
    {
      api,
      now: NOW,
      cache: await temp(),
      download: async () => Buffer.from('(fail) 並べる'),
    },
  );
  expect(report.failures).toEqual([]);
  return must(report.pages[0]).tables;
}

test('CI と稼働の表が、列の名前どおりに入る', async () => {
  const tables = await make('internal');
  const table = (id: string) => must(tables.find((one) => one.id === id));
  const rows = (id: string) => {
    const { columns, rows: all } = table(id);
    expect(all.every((row) => row.length === columns.length)).toBe(true);
    return all.map((row) =>
      Object.fromEntries(columns.map((column, i) => [column.id, row[i] ?? null])),
    );
  };
  expect(rows('ci-runs').map(({ main, ok, fell }) => [main, ok, fell])).toEqual([
    [false, false, true],
    [false, true, false],
    [true, false, true],
  ]);
  expect(rows('ci-jobs').filter(({ fell }) => fell === true)).toMatchObject([
    { job: '試験', url: 'https://github.com/acme/web/actions/runs/10100' },
  ]);
  expect(rows('ci-now')).toMatchObject([{ workflow: 'CI', state: '落ちている', streak: 1 }]);
  expect(rows('ci-failures')).toMatchObject([{ cause: 'テストが落ちた', line: '(fail) 並べる' }]);
  expect(rows('uptime').map(({ ok }) => ok)).toEqual([true, false, true]);
  expect(rows('outages')).toMatchObject([{ site: '表', open: false, minutes: 60 }]);
});

test('公開のレポートには、表を入れない', async () => {
  expect(await make('public')).toEqual([]);
});
