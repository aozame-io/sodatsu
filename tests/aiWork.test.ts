import { describe, expect, test } from 'bun:test';

import { formatWork, parseWork } from '../src/data/aiWork.ts';
import type { Pull, PullCommit } from '../src/index.ts';
import { fairGap, modelName, originOf, secondsOf, worksOf } from '../src/plugins/aiWork.ts';

const commit = (message: string, merge = false): PullCommit => ({ sha: '', at: 0, merge, message });
const pull = (over: Partial<Pull>): Pull =>
  ({ body: '', branch: 'work', labels: [], commits: [], ...over }) as Pull;

describe('AI-Work の行', () => {
  test('書いたものを、そのまま読める', () => {
    const works = [
      { tool: 'claude-code', model: 'claude-opus-5-6', seconds: 754 },
      { tool: 'codex', model: null, seconds: null },
    ];
    expect(parseWork(works.map((w) => `AI-Work: ${formatWork(w)}`).join('\n'))).toEqual(works);
  });

  test('知らない項目は読み飛ばし、読めない時間は「無い」にする', () => {
    expect(
      parseWork(
        'AI-Work: tool=x; cost=3; active=たくさん\nAI-Work: active=5s\n文中の AI-Work: tool=y',
      ),
    ).toEqual([{ tool: 'x', model: null, seconds: null }]);
    expect(secondsOf([{ tool: 'x', model: null, seconds: null }])).toBeNull();
  });

  test('コミットにあれば、本文の分を足さない', () => {
    const body = 'AI-Work: tool=codex; active=60s';
    expect(secondsOf(worksOf(pull({ body })))).toBe(60);
    const commits = [
      commit('a\n\nAI-Work: tool=codex; active=10s'),
      commit('b\n\nAI-Work: tool=codex; active=20s', true),
    ];
    expect(secondsOf(worksOf(pull({ body, commits })))).toBe(30);
  });
});

describe('ツールとモデルの見分け方', () => {
  test('記録、署名、ラベル、ブランチ名の順に決める', () => {
    const labels = { tools: { 'ai:cursor': 'Cursor' } };
    const branch = 'codex/fix';
    const at = (over: Partial<Pull>) => {
      const { tools, evidence } = originOf(pull({ branch, ...over }), labels);
      return [...tools, evidence];
    };
    expect(at({})).toEqual(['Codex', 'ブランチ名だけ']);
    expect(at({ labels: ['ai:cursor'] })).toEqual(['Cursor', 'ラベル']);
    const signed = commit('a\n\nCo-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>');
    expect(at({ labels: ['ai:cursor'], commits: [signed] })).toEqual(['Claude Code', '署名']);
    expect(at({ commits: [signed, commit('b\n\nAI-Work: tool=devin')] })).toEqual([
      'Devin',
      '記録',
    ]);
  });

  test('手がかりが無ければ、決めない。取りこんだコミットの署名は見ない', () => {
    const merged = commit('Merge\n\nCo-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>', true);
    expect(originOf(pull({ commits: [merged] }))).toEqual({
      tools: [],
      models: [],
      evidence: null,
    });
  });

  test('Claude のモデルというだけでは、Claude Code と決めない', () => {
    const other = commit('a\n\nCo-authored-by: Claude Opus 5.6 <bot@example.com>');
    expect(originOf(pull({ commits: [other] }))).toEqual({
      tools: [],
      models: ['Claude Opus 5.6'],
      evidence: null,
    });
  });

  test('モデルの id と名前を、同じものとして数える', () => {
    expect(
      [
        'claude-opus-5-6',
        'claude-opus-5-6[1m]',
        'claude-haiku-4-5-20251001',
        'claude-fable-6',
        'gpt-9',
      ].map(modelName),
    ).toEqual([
      'Claude Opus 5.6',
      'Claude Opus 5.6',
      'Claude Haiku 4.5',
      'Claude Fable 6',
      'gpt-9',
    ]);
  });
});

test('モデルの差は、同じ日と同じ重さの中だけで比べる', () => {
  const row = (model: string, day: string, passed: boolean) => ({
    number: 0,
    tool: '',
    evidence: null,
    model,
    weight: '小',
    day,
    lines: 0,
    seconds: null,
    passed,
  });
  // 甲は楽な日に多く、乙は大変な日に多い。同じ日の中では差が無い
  const rows = [
    ...Array.from({ length: 9 }, () => row('甲', '楽', true)),
    row('乙', '楽', true),
    row('甲', '大変', false),
    ...Array.from({ length: 9 }, () => row('乙', '大変', false)),
  ];
  expect(fairGap(rows, '甲')?.gap).toBe(0);
  expect(fairGap([row('甲', '楽', true)], '甲')).toBeNull();
});
