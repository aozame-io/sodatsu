import { expect, test } from 'bun:test';

import { periodOf } from '../src/period.ts';
import { digest } from '../src/render/digest.ts';
import type { Page, Report } from '../src/report.ts';
import { NOW } from './fakeGitHub.ts';

const page = (findings: Page['findings'], repo: string | null = 'acme/web'): Page => ({
  repo,
  findings,
  sections: [],
  notes: [],
  lack: '',
  variants: [],
  screen: null,
  tables: [],
});
const report = (top: Page, more: Partial<Report> = {}): Report => ({
  audience: 'public',
  period: periodOf(NOW, 9, 'day'),
  overview: null,
  pages: [top],
  dropped: [],
  failures: [],
  digest: {},
  ...more,
});
const found: Page['findings'] = [
  { tone: 'good', text: '良い。' },
  { tone: 'thin', text: '足りない。' },
  { tone: 'neutral', text: '目立\nつ。' },
  { tone: 'bad', text: '悪い。' },
];

test('悪くなったものから並べ、数の足りないものは載せない。1 件は 1 行', () => {
  const lines = digest(report(page(found)), page(found)).split('\n');
  expect(lines[0]).toBe('acme/web の開発レポート');
  expect(lines.slice(3)).toEqual([
    '・悪くなった: 悪い。',
    '・目立つ: 目立 つ。',
    '・良くなった: 良い。',
    '',
  ]);
});

test('上限を越えた数、落ちた指標、レポートの場所を書く', () => {
  const failures = [
    { plugin: 'a', error: '内側の訳' },
    { plugin: 'a', error: '内側の訳' },
  ];
  const text = digest(
    report(page(found), { failures, digest: { most: 1, url: 'https://example.com/r/' } }),
    page(found),
  );
  expect(text).toEndWith(
    '・悪くなった: 悪い。\nほかに 2 件ある。\n取れなかった指標が 1 個ある。\n\nhttps://example.com/r/\n',
  );
});

test('まとめでは、どのリポジトリのものかを付ける。何も無ければ、そう書く', () => {
  const top = page([{ tone: 'bad', text: '悪い。', repo: 'acme/api' }], null);
  expect(digest(report(top), top)).toContain('・acme/api 悪くなった: 悪い。');
  const quiet = page([{ tone: 'thin', text: '足りない。' }]);
  expect(digest(report(quiet), quiet)).toContain('大きく変わった数字は無い。');
});
