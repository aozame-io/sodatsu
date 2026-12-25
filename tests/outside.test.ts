import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { incidentOf, readOutside, ticketOf } from '../src/data/outside.ts';
import { build, delivery, type RepoOptions, tickets, velocity } from '../src/index.ts';
import { linker, stays } from '../src/plugins/tickets.ts';
import { ago, fakeGitHub, type FakePull, NOW } from './fakeGitHub.ts';
import { must } from './must.ts';

const made: string[] = [];
afterAll(() => Promise.all(made.map((dir) => rm(dir, { recursive: true }))));
async function temp(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'sodatsu-outside-'));
  made.push(dir);
  return dir;
}
async function file(rows: readonly object[] | string): Promise<string> {
  const path = join(await temp(), 'data.jsonl');
  await writeFile(
    path,
    typeof rows === 'string' ? rows : rows.map((row) => JSON.stringify(row)).join('\n'),
  );
  return path;
}
async function run(options: Partial<RepoOptions>, pulls: FakePull[] = [], releases: number[] = []) {
  const { api } = fakeGitHub({ 'acme/web': { pulls, releases } });
  const report = await build(
    {
      repos: [{ repo: 'acme/web', ...options }],
      plugins: [tickets, delivery, velocity],
      bucket: 'hour',
    },
    { api, now: NOW, cache: await temp() },
  );
  const page = must(report.pages[0]);
  const panels = page.sections.flatMap((section) => section.panels);
  const stat = (label: string) => panels.find((p) => p.type === 'stat' && p.label === label);
  const table = (title: string) => {
    const found = panels.find((p) => p.type === 'table' && p.title.startsWith(title));
    return found?.type === 'table' ? found.rows : undefined;
  };
  return { report, page, stat, table };
}
const pull = (merged: number, over: Partial<FakePull> = {}): FakePull => ({
  title: '題名だけ',
  opened: merged + 1,
  merged,
  ...over,
});
const ticket = (id: string, over: object = {}) => ({
  id,
  createdAt: ago(50),
  closedAt: ago(2),
  ...over,
});

describe('ファイルの形', () => {
  test('時刻は、UTC からのずれが付いたものだけを読む', () => {
    const at = (createdAt: unknown) => ticketOf({ id: 'A-1', createdAt })?.createdAt ?? null;
    const same = Date.parse('2026-06-01T00:00:00Z');
    expect(
      [
        '2026-06-01T00:00:00Z',
        '2026-06-01T09:00:00+09:00',
        '2026-06-01T09:00:00.000+0900',
        '2026-06-01',
      ].map(at),
    ).toEqual([same, same, same, same]);
    expect(['2026-06-01T00:00:00', '06/01/2026', '2026-13-01', '', 5, null].map(at)).toEqual([
      null,
      null,
      null,
      null,
      null,
      null,
    ]);
  });

  test('終わりが始まりより前のもの、読めない時刻のあるものは使わない', () => {
    expect(ticketOf(ticket('A-1', { closedAt: ago(60) }))).toBeNull();
    expect(ticketOf(ticket('A-1', { closedAt: 'きのう' }))).toBeNull();
    expect(ticketOf(ticket('A-1', { states: [{ name: '作業中', at: 'x' }] }))).toBeNull();
    expect(incidentOf({ id: 1, startedAt: ago(1), resolvedAt: ago(2) })).toBeNull();
    expect(incidentOf({ id: 1, startedAt: ago(1) })).toMatchObject({
      id: '1',
      resolvedAt: null,
      fixedBy: null,
    });
  });

  test('題名と人の名前は持たない', () => {
    expect(
      JSON.stringify(ticketOf(ticket('A-1', { title: '秘密の題名', assignee: 'alice' }))),
    ).not.toMatch(/秘密|alice/u);
  });

  test('JSON Lines も配列も読む。同じ id は後ろの行。読めない行は、中身を書かずに数を伝える', async () => {
    const gaps: string[] = [];
    const read = async (rows: readonly object[] | string) => {
      const outside = await readOutside(await file(rows), ticketOf, (_, text) => {
        gaps.push(text);
      });
      return outside.map(({ id, points }) => [id, points]);
    };
    expect(
      await read([ticket('A-1', { points: 1 }), ticket('A-2'), ticket('A-1', { points: 3 })]),
    ).toEqual([
      ['A-1', 3],
      ['A-2', null],
    ]);
    expect(await read(JSON.stringify([ticket('A-1')], null, 2))).toEqual([['A-1', null]]);
    expect(await read('')).toEqual([]);
    expect(gaps).toEqual([]);
    expect(await read(`${JSON.stringify(ticket('A-1'))}\nhimitsu\n{"id":"A-2"}`)).toEqual([
      ['A-1', null],
    ]);
    expect(gaps).toEqual(['2 行は、id か時刻が読めないので使っていない']);
    await expect(readOutside('/himitsu/x.jsonl', ticketOf, () => {})).rejects.toThrow(
      /^設定の files に書いたファイルを開けない$/u,
    );
    await expect(read('[1, 2')).rejects.toThrow('配列でもない');
  });
});

describe('課題', () => {
  test('PR の題名、ブランチ、本文の id で結ぶ。似た id や、数字だけの id とは結ばない', () => {
    const of = linker(['WEB-1', 'WEB-12', '7'].map((id) => must(ticketOf(ticket(id)))));
    const ids = (title: string, branch = 'x', body = '') =>
      of({ title, branch, body }).map(({ id }) => id);
    expect(ids('WEB-12: 直す')).toEqual(['WEB-12']);
    expect(ids('直す', 'alice/web-1-fix-login')).toEqual(['WEB-1']);
    expect(ids('直す', 'x', 'https://example.com/browse/WEB-12 と WEB-1')).toEqual([
      'WEB-12',
      'WEB-1',
    ]);
    expect(ids('WEB-123 と COBWEB-1 と 7')).toEqual([]);
  });

  test('状態ごとの時間は、終わるまで。戻った分は足し、終わった後は入れない', () => {
    const states = [
      { name: '未着手', at: 0 },
      { name: '作業中', at: 10 },
      { name: '確認', at: 30 },
      { name: '作業中', at: 40 },
      { name: '完了', at: 50 },
    ];
    expect([...stays({ states, closedAt: 50 })]).toEqual([
      ['未着手', 10],
      ['作業中', 30],
      ['確認', 10],
    ]);
    expect([...stays({ states, closedAt: null })]).toEqual([]);
  });

  test('数字と、何のためかの手がかりと、ポイントに入る。やめたものは終わった数に入れない', async () => {
    const { report, stat, table } = await run(
      {
        files: {
          tickets: await file([
            ticket('WEB-1', {
              startedAt: ago(26),
              labels: ['bug'],
              points: 3,
              states: [
                { name: '待ち', at: ago(50) },
                { name: '作業中', at: ago(26) },
              ],
            }),
            ticket('WEB-2', { closedAt: ago(4), canceled: true, points: 8 }),
            ticket('WEB-3', { closedAt: null }),
          ]),
        },
      },
      [pull(1, { title: 'WEB-1 を片付ける' })],
    );
    expect(report.failures).toEqual([]);
    expect(stat('終わった課題')).toMatchObject({ value: 1 });
    expect(stat('作ってから終わるまで')).toMatchObject({ value: 2 });
    expect(stat('始めてから終わるまで')).toMatchObject({ value: 1 });
    expect(stat('まだ終わっていない課題')).toMatchObject({ value: 1 });
    expect(stat('PR につながった課題')).toMatchObject({ value: 100 });
    expect(stat('終わったポイント')).toMatchObject({ value: 3 });
    expect(table('状態ごとの時間')?.map(([name, share]) => [name, share])).toEqual([
      ['待ち', 50],
      ['作業中', 50],
    ]);
    expect(table('新しい 1 本')).toEqual([['#1', '直し', 'Issue や課題のラベル（bug）']]);
  });

  test('書いていなければ出ない。開けなければ、ほかの指標は出したまま、そう伝える', async () => {
    const ran = await run({}, [pull(1)]);
    expect(ran.page.sections.map(({ plugin }) => plugin)).not.toContain('tickets');
    const { page } = await run({ files: { tickets: '/himitsu/x.jsonl' } }, [pull(1)]);
    expect(page.sections.filter(({ failed }) => failed).map(({ plugin }) => plugin)).toEqual([
      'tickets',
    ]);
    expect(page.notes.join(',')).toContain('課題: 設定の files に書いたファイルを開けない');
    expect(JSON.stringify(page)).not.toContain('himitsu');
  });
});

describe('障害', () => {
  const pulls = [
    pull(20, { title: '✨ 足す' }),
    pull(9, { title: '✨ 足す' }),
    pull(5, { title: '✨ 戻す' }),
  ];
  test('失敗率、復旧、やり直しを、ファイルの障害で数える', async () => {
    const incidents = await file([
      { id: 'P1', startedAt: ago(7), resolvedAt: ago(4), fixedBy: [3] },
      { id: 'P2', startedAt: ago(1), resolvedAt: null },
    ]);
    // 19 時間前、8 時間前、4 時間前に出した。8 時間前と 4 時間前のものの後に障害
    const { stat } = await run({ files: { incidents } }, pulls, [19, 8, 4]);
    expect(stat('変更の失敗率')).toMatchObject({
      value: 66.7,
      hint: expect.stringContaining('障害があった') as string,
    });
    expect(stat('復旧までの時間')).toMatchObject({ value: 180 });
    expect(stat('やり直しのデプロイ')).toMatchObject({
      value: 33.3,
      hint: expect.stringContaining('障害の直しが入った') as string,
    });
  });

  test('直した PR がどこにも書いていなければ、0% と言わずに、直しの PR で代わりにする', async () => {
    const incidents = await file([{ id: 'P1', startedAt: ago(7), resolvedAt: ago(4) }]);
    const { stat } = await run(
      { files: { incidents } },
      [...pulls, pull(2, { title: '🐛 直す' })],
      [19, 1],
    );
    expect(stat('やり直しのデプロイ')).toMatchObject({
      hint: expect.stringContaining('代わりにしている') as string,
    });
  });

  test('ラベルとファイルの両方を書いたら止まる', async () => {
    await expect(run({ incident: 'incident', files: { incidents: 'x' } })).rejects.toThrow(
      'どちらかにする',
    );
  });
});
