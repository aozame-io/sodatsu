/** ボードを、ほかの人や別の端末に渡す形。レポートの数字は入らず、並べ方と絞り込みと文章だけが入る。 */
import { rec } from '../json.ts';
import { type Board, NAME_LIMIT, readKeptBoard } from './boards.ts';
import type { Choices } from './view.ts';

/** 残す形（boards.ts）とは別に数える。渡した相手の sodatsu が古いこともある */
const VERSION = 1;
const KIND = 'sodatsu-boards';
/** リンクの、# の後ろの始まり。ボードの id には - が入らないので、重ならない */
const SHARED = 'board/shared-';
/** 広げたあとの大きさ。小さく縮めた大きなものを渡されても、開く人のブラウザを止めない */
const MOST_BYTES = 500_000;
const MOST_BOARDS = 50;
/** これより長いリンクは、チャットやメールで途中が切れやすい */
export const LONG_LINK = 6000;

export type Shared = Omit<Board, 'id'>;
export type Received = {
  boards: Shared[];
  /** このレポートに無いか、読めないので抜いたパネル */
  lost: number;
};

const partOf = ({ name, panels, filters }: Shared): Shared => ({
  name,
  panels,
  ...(filters === undefined ? {} : { filters }),
});
export const sharedText = (boards: readonly Shared[], space = 0): string =>
  JSON.stringify({ kind: KIND, version: VERSION, boards: boards.map(partOf) }, null, space);

/** ファイルかリンクの中身を読む。形が違えば、訳を文にして投げる */
export function readShared(text: string, choices: Choices): Received {
  let given: unknown;
  try {
    given = JSON.parse(text);
  } catch {
    throw new Error('ボードのファイルとして読めない');
  }
  const { kind, version, boards } = rec(given);
  if (kind !== KIND || typeof version !== 'number' || !Array.isArray(boards))
    throw new Error('sodatsu で書き出したボードではない');
  if (version > VERSION)
    throw new Error('新しい版の sodatsu で書き出したボードなので、このレポートでは読めない');
  if (boards.length > MOST_BOARDS) throw new Error(`一度に読めるボードは ${MOST_BOARDS} 枚まで`);
  const read = boards.flatMap((one: unknown) => {
    const board = readKeptBoard(one, choices);
    if (board === null || board.name.trim() === '') return [];
    const { panels } = rec(one);
    return {
      board: { ...board, name: board.name.trim().slice(0, NAME_LIMIT) },
      lost: (Array.isArray(panels) ? panels.length : 0) - board.panels.length,
    };
  });
  if (read.length === 0) throw new Error('読めるボードが 1 枚も入っていない');
  return {
    boards: read.map(({ board }) => board),
    lost: read.reduce((all, { lost }) => all + lost, 0),
  };
}

/** 流れを最後まで読む。大きすぎれば、途中でやめる */
async function bytesOf(stream: ReadableStream<Uint8Array<ArrayBuffer>>): Promise<Uint8Array> {
  const reader = stream.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  let chunk = await reader.read();
  // oxlint-disable-next-line no-restricted-syntax -- 届いた分から順に読み、上限を越えたら止める
  while (!chunk.done) {
    const { value } = chunk;
    size += value.length;
    if (size > MOST_BYTES) {
      // oxlint-disable-next-line no-await-in-loop -- ここで終わる
      await reader.cancel();
      throw new Error('リンクの中身が大きすぎる');
    }
    parts.push(value);
    // oxlint-disable-next-line no-await-in-loop -- 前の分を読み終えないと、次は届かない
    chunk = await reader.read();
  }
  const whole = new Uint8Array(size);
  let at = 0;
  parts.forEach((part) => {
    whole.set(part, at);
    at += part.length;
  });
  return whole;
}
const through = (
  bytes: Uint8Array<ArrayBuffer>,
  by: CompressionStream | DecompressionStream,
): Promise<Uint8Array> => bytesOf(new Blob([bytes]).stream().pipeThrough(by));

/** URL の # の後ろに置く文字 */
export async function hashOf(board: Shared): Promise<string> {
  const small = await through(
    new TextEncoder().encode(sharedText([board])),
    new CompressionStream('deflate-raw'),
  );
  const letters = Array.from(small, (byte) => String.fromCodePoint(byte)).join('');
  return `${SHARED}${btoa(letters).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')}`;
}
export const isShared = (hash: string): boolean => hash.startsWith(`#${SHARED}`);
export async function readHash(hash: string, choices: Choices): Promise<Received> {
  let text: string;
  try {
    const letters = atob(
      hash
        .slice(SHARED.length + 1)
        .replaceAll('-', '+')
        .replaceAll('_', '/'),
    );
    const bytes = Uint8Array.from(letters, (letter) => letter.codePointAt(0) ?? 0);
    text = new TextDecoder().decode(await through(bytes, new DecompressionStream('deflate-raw')));
  } catch {
    throw new Error('リンクが途中で切れているか、壊れている。もう一度送ってもらう');
  }
  return readShared(text, choices);
}
