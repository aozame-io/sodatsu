import { afterAll, describe, expect, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { formatWork, parseWork } from '../src/data/aiWork.ts';
import type { Pull, PullCommit } from '../src/index.ts';
import { fairGap, modelName, originOf, secondsOf, worksOf } from '../src/plugins/aiWork.ts';
import { current, EMPTY, onCommitted, onHook, onPrepare, type State } from '../src/record.ts';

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

describe('時間の測り方', () => {
  const S = 1000;
  const play = (events: [event: string, second: number, model?: string][]): State =>
    events.reduce(
      (state, [event, at, model]) => onHook(state, event, model ?? null, at * S),
      EMPTY,
    );
  const total = (state: State): number => Object.values(state.spent).reduce((a, b) => a + b, 0) / S;

  test('番と番の間（人が考えている時間）は数えない', () => {
    expect(
      total(
        play([
          ['UserPromptSubmit', 0],
          ['Stop', 30],
          ['UserPromptSubmit', 900],
          ['Stop', 910],
        ]),
      ),
    ).toBe(40);
  });
  test('許可を待っていた時間は数えない', () => {
    expect(
      total(
        play([
          ['UserPromptSubmit', 0],
          ['PermissionRequest', 10],
          ['PostToolUse', 5000],
          ['Stop', 5005],
        ]),
      ),
    ).toBe(15);
  });
  test('終わりを告げずに切れた番は、最後の出来事までにする', () => {
    expect(
      total(
        play([
          ['UserPromptSubmit', 0],
          ['PostToolUse', 20],
          ['UserPromptSubmit', 9000],
          ['Stop', 9010],
        ]),
      ),
    ).toBe(30);
    expect(
      total(
        play([
          ['UserPromptSubmit', 0],
          ['PostToolUse', 20],
          ['SessionEnd', 9000],
        ]),
      ),
    ).toBe(20);
  });
  test('途中でモデルを替えたら、分けて書く', () => {
    const state = play([
      ['UserPromptSubmit', 0],
      ['PreToolUse', 10, 'a'],
      ['PostToolUse', 15, 'b'],
      ['PreToolUse', 15, 'b'],
    ]);
    expect(onPrepare(state, 't', 20 * S).lines).toEqual([
      'tool=t; model=a; active=10s',
      'tool=t; model=b; active=10s',
    ]);
  });
  test('コミットした分だけを引く。やめたコミットの分は次に回る', () => {
    const start = play([
      ['UserPromptSubmit', 0, 'a'],
      ['PreToolUse', 0],
    ]);
    const stopped = onPrepare(start, 't', 10 * S).state;
    const { lines, state } = onPrepare(stopped, 't', 25 * S);
    expect(lines).toEqual(['tool=t; model=a; active=25s']);
    const later = onHook(onHook(state, 'PostToolUse', 'a', 27 * S), 'PreToolUse', 'a', 27 * S);
    expect(onPrepare(onCommitted(later), 't', 30 * S).lines).toEqual([
      'tool=t; model=a; active=5s',
    ]);
  });
  test('フックが動いていなければ、時間を書かない', () => {
    expect(onPrepare(EMPTY, 't', 0).lines).toEqual(['tool=t']);
    // 途中で届かなくなったら、それまでに測った分だけ
    const lost = play([
      ['UserPromptSubmit', 0, 'a'],
      ['PreToolUse', 5],
      ['PostToolUse', 10],
    ]);
    expect(onPrepare(lost, 't', 9000 * S).lines).toEqual(['tool=t; model=a; active=10s']);
  });
});

describe('git のフック', () => {
  const dirs: string[] = [];
  afterAll(() => dirs.forEach((dir) => rmSync(dir, { recursive: true })));
  const root = join(import.meta.dir, '..');
  const script = join(root, 'src/record.ts');

  function repo() {
    const dir = mkdtempSync(join(tmpdir(), 'sodatsu-git-'));
    dirs.push(dir);
    const {
      CLAUDE_CODE_SESSION_ID: _,
      AI_WORK_SESSION: __,
      CODEX_SESSION_ID: ___,
      CODEX_THREAD_ID: ____,
      ...rest
    } = process.env;
    const env = { ...rest, AI_WORK_DIR: join(dir, 'state') };
    const git = (args: string[], more: Record<string, string> = {}) =>
      execFileSync(
        'git',
        [
          '-c',
          'commit.gpgsign=false',
          '-c',
          'user.name=t',
          '-c',
          'user.email=t@example.com',
          ...args,
        ],
        {
          cwd: dir,
          env: { ...env, ...more },
          encoding: 'utf8',
        },
      );
    git(['init', '-q']);
    ['prepare-commit-msg', 'post-commit'].forEach((name) => {
      const body = readFileSync(join(root, '.githooks', name), 'utf8').replace(
        'src/record.ts',
        script,
      );
      writeFileSync(join(dir, '.git/hooks', name), body, { mode: 0o755 });
    });
    const hook = (input: object, tool = 'claude-code') =>
      execFileSync('node', [script, 'hook', '--tool', tool], { env, input: JSON.stringify(input) });
    return { git, hook, state: env.AI_WORK_DIR };
  }

  test('AI のコミットにだけ、ほかの末尾の行と並べて書く', () => {
    const { git, hook } = repo();
    git(['commit', '-q', '--allow-empty', '-m', '人のコミット']);
    expect(git(['log', '-1', '--format=%B'])).not.toContain('AI-Work');
    hook({ session_id: 's1', hook_event_name: 'UserPromptSubmit' });
    hook({ session_id: 's1', hook_event_name: 'PreToolUse', model: 'claude-opus-5-6' });
    execFileSync('sleep', ['1']);
    git(
      [
        'commit',
        '-q',
        '--allow-empty',
        '-m',
        '直す\n\nCo-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>',
      ],
      { CLAUDE_CODE_SESSION_ID: 's1' },
    );
    const body = git(['log', '-1', '--format=%B']);
    expect(body).toMatch(
      /anthropic\.com>\nAI-Work: tool=claude-code; model=claude-opus-5-6; active=\d+s\n/u,
    );
    expect(body).not.toMatch(/\d{4}-\d\d-\d\d|\d\d:\d\d/u);
  }, 20_000);

  test('Codex のコミットは、Codex が道具に渡すセッションの id で見分ける', () => {
    const { git, hook } = repo();
    hook({ session_id: 'c1', hook_event_name: 'UserPromptSubmit', model: 'gpt-test' }, 'codex');
    hook({ session_id: 'c1', hook_event_name: 'PreToolUse', model: 'gpt-test' }, 'codex');
    execFileSync('sleep', ['1']);
    const inside = { CODEX_SESSION_ID: 'c1', CODEX_THREAD_ID: 'c1' };
    git(['commit', '-q', '--allow-empty', '-m', 'a'], inside);
    expect(git(['log', '-1', '--format=%B'])).toMatch(
      /AI-Work: tool=codex; model=gpt-test; active=\d+s\n/u,
    );
    // Claude Code から動かした Codex には、両方の印が見える
    git(['commit', '-q', '--allow-empty', '-m', 'b'], { ...inside, CLAUDE_CODE_SESSION_ID: 's1' });
    expect(git(['log', '-1', '--format=%B'])).toContain('tool=codex');
  }, 20_000);

  // root は、書き込みを禁じたフォルダにも書ける
  test.skipIf(process.getuid?.() === 0)(
    '書いたことを残せなければ、同じ時間を 2 回書かないように、時間を書かない',
    () => {
      const { git, hook, state } = repo();
      hook({ session_id: 'c1', hook_event_name: 'PreToolUse', model: 'gpt-test' }, 'codex');
      execFileSync('sleep', ['1']);
      chmodSync(state, 0o555);
      git(['commit', '-q', '--allow-empty', '-m', 'a'], { CODEX_SESSION_ID: 'c1' });
      chmodSync(state, 0o755);
      expect(git(['log', '-1', '--format=%B'])).toBe(
        'a\n\nAI-Work: tool=codex; model=gpt-test\n\n',
      );
    },
    20_000,
  );
});

test('AI_WORK_SESSION があれば、それを先に使う。印が無ければ、人のコミット', () => {
  expect(current({ AI_WORK_SESSION: 'aider:1', CODEX_SESSION_ID: 'c1' })?.tool).toBe('aider');
  expect(current({ CODEX_THREAD_ID: 'c1' })?.tool).toBe('codex');
  expect(current({})).toBeNull();
});
