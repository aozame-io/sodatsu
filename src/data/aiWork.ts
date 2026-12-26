/**
 * AI の作業の記録。コミットの末尾か、PR の本文に、1 行ずつ書いてあるものを読む。
 *
 *   AI-Work: tool=claude-code; model=claude-opus-5-6; active=754s
 *
 * active は、ツールが動いていた長さ（秒）。測れなければ書かない。知らない項目は読み飛ばす
 */
export type AiWork = { tool: string; model: string | null; seconds: number | null };

export function formatWork({ tool, model, seconds }: AiWork): string {
  return [
    `tool=${tool}`,
    ...(model === null ? [] : [`model=${model}`]),
    ...(seconds === null ? [] : [`active=${Math.round(seconds)}s`]),
  ].join('; ');
}

export function parseWork(text: string): AiWork[] {
  return [...text.matchAll(/^AI-Work:(.*)$/gimu)].flatMap(([, line = '']) => {
    const fields = new Map(
      line.split(';').map((part) => {
        const [key = '', ...value] = part.split('=');
        return [key.trim().toLowerCase(), value.join('=').trim()] as const;
      }),
    );
    const tool = fields.get('tool') ?? '';
    if (tool === '') return [];
    const model = fields.get('model') ?? '';
    const active = /^(\d+)s$/u.exec(fields.get('active') ?? '')?.[1];
    return [
      {
        tool,
        model: model === '' ? null : model,
        seconds: active === undefined ? null : Number(active),
      },
    ];
  });
}
