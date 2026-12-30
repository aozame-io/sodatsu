/** 最初から付いてくるボード。何を知るための 1 枚かと、並べるパネルを、ここで決める。 */
import type { Table } from '../bi/table.ts';
import type { Board } from './boards.ts';
import { type Choices, fitting, type PanelPlace, type View } from './view.ts';

/** 付いてくるボードのうち、並びを設定ファイルの view で決める 1 枚の id */
export const FIRST = 'first';
/** 付いてくるボード。何を知るための 1 枚かを about に書く */
export type Ready = Board & { about: string };
/** 並びを設定ファイルの view で決める 1 枚 */
export const firstOf = ({ panels, filters }: Pick<View, 'panels' | 'filters'>): Ready => ({
  id: FIRST,
  name: '状況',
  about: 'いま何が変わったかと、いつも見る数字。',
  panels,
  ...(filters === undefined ? {} : { filters }),
});
const READY: readonly Ready[] = [
  {
    id: 'productivity',
    name: '生産性',
    about: 'どれだけ速く入っているかと、どこで止まり、何に力を使っているか。',
    panels: [
      { id: 'wait' },
      { id: 'lead' },
      { id: 'merged' },
      { id: 'lines' },
      { id: 'wait:chart', width: 2 },
      { id: 'merged:chart', width: 2 },
      {
        id: 'data:open-pulls',
        title: '開いている PR が待っているもの',
        width: 2,
        look: 'rank',
        query: { table: 'open-pulls', measure: { how: 'count' }, by: 'wait' },
      },
      {
        id: 'data:issue-moves',
        title: '開いた Issue と閉じた Issue',
        width: 2,
        query: { table: 'issue-moves', measure: { how: 'count' }, by: 'at', split: 'what' },
      },
      {
        id: 'data:open-issues',
        title: 'まだ返事の無い Issue',
        width: 2,
        look: 'number',
        query: {
          table: 'open-issues',
          measure: { how: 'count' },
          filters: [{ column: 'answered', is: 'eq', value: false }],
        },
      },
      {
        id: 'data:open-pulls-age',
        title: '開いている PR の日数（中央値）',
        width: 2,
        look: 'number',
        query: { table: 'open-pulls', measure: { how: 'median', column: 'age' } },
      },
      { id: 'report:stalls', width: 4 },
      { id: 'report:velocity', width: 4 },
    ],
  },
  {
    id: 'quality',
    name: '品質',
    about: 'やり直さずに通っているかと、CI とテストの様子。',
    panels: [
      { id: 'firstPass' },
      { id: 'ciTime' },
      { id: 'firstPass:chart', width: 2 },
      { id: 'viewpoints', width: 2 },
      { id: 'ciTime:chart', width: 2 },
      {
        id: 'data:file-changes',
        title: 'よく変わるファイル',
        width: 2,
        look: 'rank',
        query: { table: 'file-changes', measure: { how: 'count' }, by: 'path', limit: 10 },
      },
      {
        id: 'data:files',
        title: '長いファイル',
        width: 2,
        look: 'rank',
        query: { table: 'files', measure: { how: 'max', column: 'lines' }, by: 'path', limit: 10 },
      },
      {
        id: 'data:code-size',
        title: '製品コードの行数',
        width: 2,
        look: 'line',
        // 同じ日を何度か数えていることがあるので、足さない
        query: {
          table: 'code-size',
          measure: { how: 'max', column: 'lines' },
          by: 'at',
          filters: [{ column: 'category', is: 'eq', value: '製品コード' }],
        },
      },
      {
        id: 'data:issue-labels',
        title: '開いている Issue のラベル',
        width: 4,
        look: 'rank',
        query: { table: 'issue-labels', measure: { how: 'count' }, by: 'label', limit: 10 },
      },
      {
        id: 'data:ci-failures',
        title: 'CI が落ちた訳',
        width: 2,
        look: 'rank',
        query: { table: 'ci-failures', measure: { how: 'count' }, by: 'cause', limit: 10 },
      },
      {
        id: 'data:ci-runs',
        title: 'ワークフローごとの、落ちた割合',
        width: 2,
        look: 'rank',
        query: {
          table: 'ci-runs',
          measure: { how: 'share', column: 'fell' },
          by: 'workflow',
          limit: 10,
        },
      },
      {
        id: 'data:package-versions',
        title: '直接使うパッケージの古さ',
        width: 2,
        look: 'rank',
        query: { table: 'package-versions', measure: { how: 'count' }, by: 'gap' },
      },
      {
        // 見つからないときも、聞けなかったときも表が無い。区別が付かないので、0 件とは見せずパネルごと出さない
        id: 'data:advisories',
        title: '注意の出ているパッケージ（重さごと）',
        width: 2,
        look: 'rank',
        query: { table: 'advisories', measure: { how: 'count' }, by: 'level' },
      },
      { id: 'falls', width: 4 },
      { id: 'report:ci-falls', width: 4 },
      { id: 'report:tests', width: 4 },
      { id: 'report:rework', width: 4 },
    ],
  },
  {
    id: 'stability',
    name: '安定',
    about: '壊さずに出せているかと、いま動いているか。サイトの稼働は、記録を始めると出る。',
    panels: [
      { id: 'report:ci-status', width: 4 },
      {
        id: 'data:uptime',
        title: 'サイトが落ちていた回の割合',
        width: 2,
        look: 'rank',
        query: { table: 'uptime', measure: { how: 'share', column: 'fell' }, by: 'site' },
      },
      {
        id: 'data:outages',
        title: 'サイトが落ちていた時間',
        width: 2,
        look: 'bar',
        query: {
          table: 'outages',
          measure: { how: 'sum', column: 'minutes' },
          by: 'from',
          split: 'site',
        },
      },
      {
        id: 'data:uptime-ms',
        title: 'サイトが答えるまでの時間（中央値）',
        width: 2,
        look: 'line',
        query: {
          table: 'uptime',
          measure: { how: 'median', column: 'ms' },
          by: 'at',
          split: 'site',
        },
      },
      {
        id: 'data:deploys-now',
        title: '環境ごとの、最後のデプロイ',
        width: 2,
        look: 'rows',
        query: { table: 'deploys-now', measure: { how: 'count' } },
      },
      { id: 'mainFail' },
      { id: 'mainFail:chart', width: 3 },
      {
        id: 'data:build-sizes',
        title: '作ったものの大きさ',
        width: 4,
        look: 'line',
        query: {
          table: 'build-sizes',
          measure: { how: 'max', column: 'size' },
          by: 'at',
          split: 'name',
        },
      },
      { id: 'report:delivery', width: 4 },
      { id: 'report:release-contents', width: 4 },
    ],
  },
];
/** 付いてくるボードのうち、このページで出せるもの。出せないパネルと、行が 1 つも無い表のパネルは抜く */
export function readyFor(choices: Choices, tables: readonly Table[]): Ready[] {
  const full = new Set(tables.filter(({ rows }) => rows.length > 0).map(({ id }) => id));
  const able = ({ query }: PanelPlace): boolean => query === undefined || full.has(query.table);
  // まとめでは、動きをリポジトリごとの線に分ける。混ぜて数えると、どこの動きか分からない
  const apart = (panel: PanelPlace): PanelPlace =>
    choices.many && panel.query?.by === 'at' && panel.query.split === undefined
      ? { ...panel, query: { ...panel.query, split: 'repo' } }
      : panel;
  return READY.map((one) => ({
    ...one,
    panels: fitting(one.panels, choices).filter(able).map(apart),
  })).filter(({ panels }) => panels.length > 0);
}
export const isReady = (id: string): boolean => id === FIRST || READY.some((one) => one.id === id);
