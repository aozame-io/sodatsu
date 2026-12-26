/** 外のコマンドを起こす。 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

// oxlint-disable-next-line typescript/strict-void-return -- execFile は子のプロセスを返すが、promisify は使わない
export const command = promisify(execFile);
