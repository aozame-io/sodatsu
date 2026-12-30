/** PR を 1 本ずつの表にする。ボードで絞ったり、集計したりするためのもので、「指標」の節は出さない。 */
import { GitMergeIcon } from '@najimu/icons/preact';

import { definePlugin } from '../plugin.ts';
import { minutes } from '../time.ts';
import { firstPass, lines } from './shared.ts';

type Row = readonly (string | number | boolean | null)[];
const STATES = { merged: '入った', open: '開いている', closed: '閉じた' } as const;

export const pullTable = definePlugin<Row[]>({
  name: 'pull-table',
  title: 'プルリクエスト',
  group: 'レビューと PR',
  icon: GitMergeIcon,
  follows: 'all',
  async collect({ repo }) {
    const checks = await repo.checks();
    const all = await repo.pulls();
    return all.map((pr) => [
      pr.number,
      pr.title,
      STATES[pr.state],
      pr.author.login,
      pr.ai,
      pr.viewpoint,
      pr.weight,
      pr.created,
      pr.merged,
      pr.merged === null ? null : minutes(pr.created, pr.merged),
      lines(pr),
      pr.netFiles,
      firstPass(checks.get(pr.number)),
      `https://github.com/${repo.name}/pull/${pr.number}`,
    ]);
  },
  tables: (rows) => [
    {
      id: 'pulls',
      title: 'プルリクエスト',
      about: 'PR 1 本が 1 行。期間は、開いた日で絞る。',
      time: 'created',
      link: 'url',
      columns: [
        { id: 'number', title: '番号', type: 'number' },
        { id: 'title', title: '題名', type: 'text' },
        { id: 'state', title: '状態', type: 'text' },
        { id: 'author', title: '出した人', type: 'text' },
        { id: 'ai', title: 'AI が書いた', type: 'flag' },
        { id: 'viewpoint', title: '種類', type: 'text' },
        { id: 'weight', title: '重さ', type: 'text' },
        { id: 'created', title: '開いた日', type: 'time' },
        { id: 'merged', title: '入った日', type: 'time' },
        { id: 'wait', title: 'マージまでの時間', type: 'number', unit: '分' },
        { id: 'lines', title: '変えた行', type: 'number', unit: '行' },
        { id: 'files', title: '変えたファイル', type: 'number', unit: '個' },
        { id: 'first', title: '一発で通った', type: 'flag' },
        { id: 'url', title: 'URL', type: 'text' },
      ],
      rows,
    },
  ],
});
