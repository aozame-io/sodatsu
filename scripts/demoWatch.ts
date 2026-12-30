/** 作り物の、サイトの稼働の記録、デプロイ、落ちたログ。demo.ts が使う。 */
import { writeFile } from 'node:fs/promises';

const HOUR = 3_600_000;
/** 何時間前から何時間前まで落ちていたか */
const DOWN = [
  { site: 'API', from: 410, to: 407 },
  { site: 'お店の画面', from: 122, to: 121 },
  { site: 'API', from: 53, to: 50 },
];

/** days 日のあいだ、30 分ごとに 2 つのサイトを確かめた記録 */
export async function demoUptime(file: string, now: number, days: number): Promise<void> {
  const rows = Array.from({ length: days * 48 }, (_, i) => days * 24 - i / 2 - 0.2).flatMap(
    (hours, i) =>
      ['お店の画面', 'API'].map((site, s) => {
        const fell = DOWN.some((one) => one.site === site && hours <= one.from && hours > one.to);
        return {
          site,
          at: new Date(now - hours * HOUR).toISOString(),
          ok: !fell,
          status: fell ? 503 : 200,
          ms: 90 + s * 60 + ((i * 37) % 80),
          reason: fell ? 'HTTP 503' : null,
        };
      }),
  );
  await writeFile(file, rows.map((row) => `${JSON.stringify(row)}\n`).join(''));
}

/** 環境ごとに 2 回ずつ。「試し」の最後の 1 回だけが落ちている */
export const demoDeploys = (now: number): Record<string, object[]> => {
  const at = (hours: number): string => new Date(now - hours * HOUR).toISOString();
  const rows = [
    { id: 4, environment: '試し', hours: 3, state: 'failure' },
    { id: 3, environment: '本番', hours: 9, state: 'success' },
    { id: 2, environment: '試し', hours: 11, state: 'success' },
    { id: 1, environment: '本番', hours: 30, state: 'success' },
  ];
  return {
    deployments: rows.map(({ id, environment, hours }) => ({
      id,
      environment,
      sha: `${id}a2b3c4d5e6f`,
      created_at: at(hours),
    })),
    ...Object.fromEntries(
      rows.map(({ id, hours, state }) => [
        `deployments/${id}/statuses`,
        [{ id, state, created_at: at(hours - 0.1) }],
      ]),
    ),
  };
};

const LOGS = [
  '(fail) 検索 > 空の言葉では何も出さない [3.1ms]\nerror: expect(received).toEqual(expected)',
  "src/feature.ts(12,3): error TS2322: Type 'string' is not assignable to type 'number'.",
  'error: getaddrinfo EAI_AGAIN registry.npmjs.org',
  '(fail) 支払い > 二重に押しても 1 回だけ [30012ms]\nerror: Test timeout of 30000ms exceeded.',
  'Format issues found in above 2 files. Run without `--check` to fix.',
];
/** 落ちたジョブのログ。GitHub Actions のログと同じ形 */
export const demoLog = (path: string): Promise<Uint8Array> => {
  const id = Number(/jobs\/(\d+)\/logs$/u.exec(path)?.[1] ?? 0);
  const said = LOGS[Math.floor(id / 1000) % LOGS.length] ?? '';
  return Promise.resolve(
    Buffer.from(
      `##[group]Run 検査\n##[endgroup]\n${said}\n##[error]Process completed with exit code 1.\n`,
    ),
  );
};
