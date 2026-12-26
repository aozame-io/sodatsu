#!/usr/bin/env node
/**
 * AI が動いていた時間を、ツールのフックで測り、コミットの末尾に AI-Work の行として書く。
 *
 *   hook --tool <名前>   ツールのフックから呼ぶ。フックの JSON を標準入力で受ける（Claude Code と Codex は同じ形）
 *   prepare <ファイル>   git の prepare-commit-msg から呼ぶ。コミットの文に行を足す
 *   committed            git の post-commit から呼ぶ。書いた分を引く
 *
 * 時刻はどこにも書かない。動き始めた時刻は、人が頼んだ時刻とほぼ同じになるため。
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

// 道具を動かすたびに起きるので、軽いものだけを読む
import { formatWork } from './data/aiWork.ts';
import { rec } from './json.ts';

type Spent = Record<string, number>;
export type State = {
  /** 動いている間は、最後に数えた時刻。止まっていれば null */
  mark: number | null;
  /** 人の許可を待っている */
  waiting: boolean;
  /** 動いている道具の数。コミットも道具として動くので、0 ならフックが届いていない */
  running: number;
  model: string | null;
  /** まだコミットに書いていない分（モデルごとのミリ秒） */
  spent: Spent;
  /** コミットの文に書いて、コミットが済むのを待っている分 */
  pending: Spent;
};
export const EMPTY: State = {
  mark: null,
  waiting: false,
  running: 0,
  model: null,
  spent: {},
  pending: {},
};
/** モデルの名前が分からないうちの分 */
const NAMELESS = '';

function count(state: State, now: number): State {
  if (state.mark === null) return state;
  if (state.waiting) return { ...state, mark: now, waiting: false };
  const key = state.model ?? NAMELESS;
  const spent = { ...state.spent, [key]: (state.spent[key] ?? 0) + Math.max(0, now - state.mark) };
  return { ...state, mark: now, spent };
}

export function onHook(before: State, event: string, model: string | null, now: number): State {
  const state = { ...before, model: model ?? before.model };
  switch (event) {
    // 前の番が終わりを告げずに切れていたら、最後に数えた所までにする
    case 'UserPromptSubmit': {
      return { ...state, mark: now, waiting: false, running: 0 };
    }
    case 'PreToolUse':
    case 'PostToolUse':
    case 'PostToolUseFailure': {
      const running = event === 'PreToolUse' ? state.running + 1 : Math.max(0, state.running - 1);
      return { ...(state.mark === null ? { ...state, mark: now } : count(state, now)), running };
    }
    // 次の出来事までは、人が答えるのを待った時間とみなして数えない。その道具が動いた時間も落ちる
    case 'PermissionRequest': {
      return { ...count(state, now), waiting: true };
    }
    case 'Stop':
    case 'StopFailure':
    case 'Interrupt': {
      return { ...count(state, now), mark: null, waiting: false, running: 0 };
    }
    case 'SessionEnd': {
      return { ...state, mark: null, waiting: false, running: 0 };
    }
    default: {
      return state;
    }
  }
}

/** コミットの文に書く行と、その後の状態 */
export function onPrepare(
  before: State,
  tool: string,
  now: number,
): { lines: string[]; state: State } {
  // 道具が動いていないのにコミットが来たら、フックが途中で届かなくなっている。空いた間を、作業の時間にしない
  const state = before.running > 0 ? count(before, now) : before;
  // 名前が後から分かった分は、その名前に足す
  const spent: Spent = {};
  Object.entries(state.spent).forEach(([key, ms]) => {
    const model = key === NAMELESS ? (state.model ?? NAMELESS) : key;
    spent[model] = (spent[model] ?? 0) + ms;
  });
  const lines = Object.entries(spent)
    .filter(([, ms]) => ms >= 500)
    .map(([model, ms]) => formatWork({ tool, model: model || null, seconds: ms / 1000 }));
  // 測れていなければ、ツールだけを書く
  if (lines.length === 0) lines.push(formatWork({ tool, model: state.model, seconds: null }));
  return { lines, state: { ...state, spent, pending: spent } };
}

/** コミットが途中でやめになると呼ばれないので、その分は次のコミットに回る */
export function onCommitted(state: State): State {
  const spent = Object.fromEntries(
    Object.entries(state.spent).map(([model, ms]) => [
      model,
      Math.max(0, ms - (state.pending[model] ?? 0)),
    ]),
  );
  return { ...state, spent, pending: {} };
}

const DIR = process.env['AI_WORK_DIR'] ?? join(homedir(), '.cache', 'ai-work');
const fileOf = (tool: string, session: string): string =>
  join(DIR, `${`${tool}-${session}`.replaceAll(/[^\w.-]/gu, '_')}.json`);

function read(file: string): State {
  try {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- このファイルの save が書いたもの。壊れていれば、JSON.parse が落ちて EMPTY になる
    return { ...EMPTY, ...(JSON.parse(readFileSync(file, 'utf8')) as Partial<State>) };
  } catch {
    return EMPTY;
  }
}
function save(file: string, state: State): void {
  mkdirSync(DIR, { recursive: true });
  const next = `${file}.${process.pid}`;
  writeFileSync(next, JSON.stringify(state));
  renameSync(next, file);
}

/**
 * コミットしたのがどのツールか。AI_WORK_SESSION（`ツール:id`）が先。人のコミットなら null。
 * Claude Code から Codex を動かすと、両方の印が見える。最後に出来事のあった方が、内側で動いている方
 */
export function current(
  env: NodeJS.ProcessEnv = process.env,
): { tool: string; file: string } | null {
  const [, tool, session] = /^([^:]+):(.+)$/u.exec(env['AI_WORK_SESSION'] ?? '') ?? [];
  if (tool !== undefined && session !== undefined) return { tool, file: fileOf(tool, session) };
  const seen = [
    ['claude-code', env['CLAUDE_CODE_SESSION_ID']] as const,
    // CODEX_THREAD_ID は、SESSION の無い版のため
    ['codex', env['CODEX_SESSION_ID'] ?? env['CODEX_THREAD_ID']] as const,
  ].flatMap(([name, id]) =>
    id === undefined || id === '' ? [] : [{ tool: name, file: fileOf(name, id) }],
  );
  return seen.toSorted((a, b) => (read(b.file).mark ?? 0) - (read(a.file).mark ?? 0))[0] ?? null;
}

function main([command, ...rest]: string[]): void {
  const now = Date.now();
  if (command === 'hook') {
    const tool = rest[rest.indexOf('--tool') + 1] ?? 'unknown';
    const input = rec(JSON.parse(readFileSync(0, 'utf8')));
    const { session_id: session, hook_event_name: event, model } = input;
    if (typeof session !== 'string' || typeof event !== 'string') return;
    const file = fileOf(tool, session);
    save(file, onHook(read(file), event, typeof model === 'string' ? model : null, now));
    return;
  }
  const who = current();
  if (who === null) return;
  if (command === 'prepare' && rest[0] !== undefined) {
    const { state, ...made } = onPrepare(read(who.file), who.tool, now);
    let { lines } = made;
    try {
      save(who.file, state);
    } catch {
      // 書いたことを残せないと、次のコミットに同じ時間をもう一度書いてしまう
      lines = [formatWork({ tool: who.tool, model: state.model, seconds: null })];
      console.error(
        `AI の作業時間を書けなかった: ${DIR} に書き込めない。砂場の中なら、書き込める場所に足す`,
      );
    }
    const trailers = lines.flatMap((line) => ['--trailer', `AI-Work: ${line}`]);
    // パイプは使わない。Codex の砂場の中では、パイプを作る所で断られる
    const stdio = ['ignore', 'ignore', 'inherit'] as const;
    execFileSync(
      'git',
      ['interpret-trailers', '--in-place', '--if-exists', 'add', ...trailers, rest[0]],
      { stdio: [...stdio] },
    );
  } else if (command === 'committed') {
    const state = read(who.file);
    if (Object.keys(state.pending).length > 0) save(who.file, onCommitted(state));
  }
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === import.meta.filename) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    // 記録のために、作業やコミットを止めない
    console.error(`AI の作業を記録できなかった: ${String(error)}`);
  }
}
