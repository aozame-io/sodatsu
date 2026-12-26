import { afterAll, describe, expect, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { current, EMPTY, onCommitted, onHook, onPrepare, type State } from '../src/record.ts';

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
    const env = { ...rest, AI_WORK_DIR: join(dir, 'state'), LEFTHOOK_OUTPUT: 'failure' };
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
    // このリポジトリの設定のまま、記録のフックだけを入れる
    const config = readFileSync(join(root, 'lefthook.yml'), 'utf8');
    writeFileSync(join(dir, 'lefthook.yml'), config.replaceAll('src/record.ts', script));
    execFileSync(
      join(root, 'node_modules/.bin/lefthook'),
      ['install', 'prepare-commit-msg', 'post-commit'],
      { cwd: dir, env, stdio: 'ignore' },
    );
    const hook = (input: object, tool = 'claude-code') =>
      execFileSync(process.execPath, [script, 'hook', '--tool', tool], {
        env,
        input: JSON.stringify(input),
      });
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
