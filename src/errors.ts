/** 使い方の間違い。CLI は、訳だけを見せて止まる */
export class UsageError extends Error {
  override name = 'UsageError';
}

/** 投げられたものの訳。Error でないものが投げられても落ちない */
export const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);
