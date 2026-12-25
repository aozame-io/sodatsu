/** GitHub の成果物（zip）から、ファイルを取り出す。 */
import { promisify } from 'node:util';
import { inflateRaw } from 'node:zlib';

const inflate = promisify(inflateRaw);
const [END, ENTRY] = [0x06_05_4b_50, 0x02_01_4b_50];
/** 広げた後の大きさの上限。小さく縮めた巨大なファイルで、メモリーを使い切らないようにする */
const MOST = 256 * 1024 * 1024;

/** wanted に合う名前のファイルだけを広げる。暗号化したものと、4 GB を越えるもの（ZIP64）は読めない */
export async function unzip(
  bytes: Uint8Array,
  wanted: (name: string) => boolean,
): Promise<{ name: string; text: string }[]> {
  const zip = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = zip.length - 22;
  // oxlint-disable-next-line no-restricted-syntax -- 後ろから印を探し、見つけたら止まる
  while (end >= 0 && zip.readUInt32LE(end) !== END) end -= 1;
  if (end < 0) throw new Error('zip ではない');
  const count = zip.readUInt16LE(end + 10);
  let at = zip.readUInt32LE(end + 16);
  let left = MOST;
  const out: { name: string; text: string }[] = [];
  // oxlint-disable-next-line no-restricted-syntax -- 次の見出しの場所は、前の見出しの長さで決まる
  for (let i = 0; i < count; i += 1) {
    if (zip.readUInt32LE(at) !== ENTRY) throw new Error('zip の目次が壊れている');
    const method = zip.readUInt16LE(at + 10);
    const [packed, size] = [zip.readUInt32LE(at + 20), zip.readUInt32LE(at + 24)];
    const nameLength = zip.readUInt16LE(at + 28);
    const [extra, comment] = [zip.readUInt16LE(at + 30), zip.readUInt16LE(at + 32)];
    const name = zip.toString('utf8', at + 46, at + 46 + nameLength);
    const local = zip.readUInt32LE(at + 42);
    at += 46 + nameLength + extra + comment;
    if (name.endsWith('/') || !wanted(name)) continue;
    left -= size;
    if (left < 0) throw new Error('広げると大きすぎる');
    // 中身の前の見出しは、目次とは長さが違うことがある
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const body = zip.subarray(start, start + packed);
    if (method !== 0 && method !== 8) throw new Error('読めない縮め方の zip');
    // oxlint-disable-next-line no-await-in-loop -- 広げた大きさを確かめながら、1 つずつ広げる
    const plain = method === 0 ? body : await inflate(body, { maxOutputLength: Math.max(size, 1) });
    out.push({ name, text: plain.toString('utf8') });
  }
  return out;
}
