/** 立場ごとの、最初の形。指標は増やさず、先に見るものだけを変える。 */
import type { GROUPS } from '../plugin.ts';
import type { PanelPlace } from './view.ts';

export type RoleId = 'solo' | 'team' | 'oss' | 'ci';
export type Role = {
  title: string;
  /** 何を先に見せるか */
  about: string;
  /** 「めくる」で先に出す分類。書いた順 */
  groups: readonly (typeof GROUPS)[number][];
  /** 「組む」の最初の形 */
  panels: readonly PanelPlace[];
};

export const ROLES: Record<RoleId, Role> = {
  solo: {
    title: '1 人で AI と作る',
    about: 'AI の PR が一発で通っているか、どこで落ちるか',
    groups: ['CI と品質', '人と AI', '速さ'],
    panels: [
      { id: 'changes', width: 2 },
      { id: 'firstPass' },
      { id: 'ciTime' },
      { id: 'firstPass:chart', width: 2 },
      { id: 'falls', width: 2 },
      { id: 'report:ci-falls', width: 4 },
      { id: 'report:ai-work', width: 4 },
    ],
  },
  team: {
    title: '小さなチーム',
    about: 'PR がどこで止まっているか、大きくなりすぎていないか',
    groups: ['レビューと PR', '速さ', '量と大きさ'],
    panels: [
      { id: 'changes', width: 2 },
      { id: 'wait' },
      { id: 'lines' },
      { id: 'wait:chart', width: 2 },
      { id: 'lines:chart', width: 2 },
      { id: 'report:goals', width: 4 },
      { id: 'report:review', width: 4 },
      { id: 'report:open-pulls', width: 4 },
      { id: 'report:direct', width: 4 },
    ],
  },
  oss: {
    title: 'オープンソースを保守する',
    about: 'Issue と PR に手が回っているか、次のリリースに何が入るか',
    groups: ['Issue と反応', 'レビューと PR', 'リリース'],
    panels: [
      { id: 'changes', width: 2 },
      { id: 'merged' },
      { id: 'wait' },
      { id: 'report:issues', width: 4 },
      { id: 'report:review', width: 4 },
      { id: 'report:release-contents', width: 4 },
      { id: 'report:outcome', width: 4 },
    ],
  },
  ci: {
    title: '品質と CI を見る',
    about: 'CI がどこで遅く、何で落ちるか',
    groups: ['CI と品質'],
    panels: [
      { id: 'changes', width: 2 },
      { id: 'ciTime' },
      { id: 'mainFail' },
      { id: 'ciTime:chart', width: 2 },
      { id: 'mainFail:chart', width: 2 },
      { id: 'viewpoints', width: 2 },
      { id: 'report:tests', width: 4 },
      { id: 'report:ci-time', width: 4 },
      { id: 'report:ci-falls', width: 4 },
      { id: 'report:rework', width: 4 },
    ],
  },
};
export const isRole = (id: unknown): id is RoleId =>
  typeof id === 'string' && Object.hasOwn(ROLES, id);
