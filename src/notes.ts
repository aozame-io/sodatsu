/** 数字を読むときの注意の文。 */
import { type Coverage, DATASETS } from './data/types.ts';
import type { Repo } from './github/repo.ts';
import { percent } from './math.ts';
import type { Report } from './report.ts';

/** 数字が欠けている訳。自分で設定したもの（since など）は書かない */
export const missing = (coverage: readonly Coverage[]): string[] =>
  coverage.flatMap(({ data, gaps }) =>
    gaps.filter(({ kind }) => kind !== 'setting').map(({ text }) => `${DATASETS[data]}: ${text}。`),
  );

/** コミットで PR に結べなかった CI があれば、その割合を注意に書く */
export async function loose(repo: Repo): Promise<string[]> {
  // CI を読めなかったことは、missing が書く
  const { total, branch, none } = await repo
    .linked()
    .catch(() => ({ total: 0, branch: 0, none: 0 }));
  const share = (count: number): string =>
    `PR の CI ${total} 回のうち ${count} 回（${percent(count, total)}%）は、`;
  return [
    ...(branch === 0
      ? []
      : [
          `${share(branch)}コミットが PR に残っていない（force-push など）ので、走ったときに開いていた同じブランチの PR のものとした。`,
        ]),
    ...(none === 0
      ? []
      : [
          `${share(none)}どの PR のものか分からないので、PR ごとの数字（一発で通った PR など）に入れていない。`,
        ]),
  ];
}

/**
 * 働く時間だけで数えていれば、そう書く。ほかのレポートの数字と、そのまま比べられない。
 * 1 人のリポジトリでは、設定がその人の働く時間になるので、公開のレポートには何時から何時かを書かない
 */
export function worked({ options: { workHours } }: Repo, audience: Report['audience']): string[] {
  if (workHours === undefined) return [];
  const days = (workHours.days ?? [1, 2, 3, 4, 5]).map((day) => '日月火水木金土'[day]).join('');
  const span =
    audience === 'public'
      ? '設定した働く時間'
      : `働く時間（${days}の ${workHours.from} 時から ${workHours.to} 時）`;
  return [`サイクルタイム、レビュー、目標の時間は、${span}だけで数えた。`];
}
