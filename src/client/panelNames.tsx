/** ボードのパネルの id から、何のパネルかと、題名や分類を出す。 */
import { ChartBarIcon, CompareIcon, HashIcon, ListIcon } from '@najimu/icons/preact';
import type { VNode } from 'preact';

import { GROUPS } from '../plugin.ts';
import { metricOf, type MetricId, METRICS, titleOf as nameOf } from '../view/metrics.ts';
import type { PanelId, PanelPlace } from '../view/view.ts';
import { groupOfSection, leadOfSection, titleOfSection } from './sections.ts';
import { SectionIcon } from './whole.tsx';

const SUMMARY = 'まとめ';
export const isMetric = (id: string): id is MetricId => METRICS.some((m) => m.id === id);
export const chartOf = (id: PanelId): MetricId | null => {
  const name = id.split(':')[0] ?? '';
  return id.endsWith(':chart') && isMetric(name) ? name : null;
};
export const reposOf = (id: PanelId): MetricId | null => {
  const name = id.split(':')[0] ?? '';
  return id.endsWith(':repos') && isMetric(name) ? name : null;
};
export const pluginOf = (id: PanelId): string | null =>
  id.startsWith('report:') ? id.slice(7) : null;
const TITLES: Readonly<Record<string, string>> = {
  changes: '変わった所',
  falls: '期間の中で落ちた PR',
  viewpoints: '種類ごとの、一発で通った割合',
};
export function titleOf(id: PanelId, branch: string): string {
  const chart = chartOf(id);
  if (chart !== null) return `${nameOf(metricOf(chart), branch)}の動き`;
  const repos = reposOf(id);
  if (repos !== null) return `${nameOf(metricOf(repos), branch)}をリポジトリで比べる`;
  if (isMetric(id)) return nameOf(metricOf(id), branch);
  const plugin = pluginOf(id);
  if (plugin !== null) return titleOfSection(plugin);
  if (id.startsWith('text:')) return '文章';
  return TITLES[id] ?? id;
}

/** 付けた題名があればそれ。無ければ中身の名前 */
export const nameFor = ({ id, title }: PanelPlace, branch: string): string =>
  title ?? titleOf(id, branch);
/** 数字、その動き、リポジトリの比べのうち、どの数字のものか */
export const metricFor = (id: PanelId): MetricId | null =>
  isMetric(id) ? id : (chartOf(id) ?? reposOf(id));

const ORDER: readonly string[] = [SUMMARY, ...GROUPS];
/** 分類の並ぶ順。自分で付けた分類は、付いてくるものの後ろ */
export const placeOf = (group: string): number =>
  ORDER.includes(group) ? ORDER.indexOf(group) : ORDER.length;
/** 一覧での分類とアイコンと、探すための言葉 */
export function aboutOf(id: PanelId): {
  group: string;
  icon: VNode;
  description: string;
  keywords: string;
} {
  const plugin = pluginOf(id);
  if (plugin !== null)
    return {
      group: groupOfSection(plugin),
      icon: <SectionIcon plugin={plugin} />,
      description: '表とグラフ',
      keywords: `${plugin} ${leadOfSection(plugin) ?? ''}`,
    };
  const chart = chartOf(id);
  const repos = reposOf(id);
  const metric = metricOf(chart ?? repos ?? (isMetric(id) ? id : 'firstPass'));
  if (repos !== null)
    return {
      group: metric.group,
      icon: <CompareIcon />,
      description: 'リポジトリごとの棒',
      keywords: `${id} ${metric.how}`,
    };
  if (chart !== null || isMetric(id))
    return {
      group: metric.group,
      icon: chart === null ? <HashIcon /> : <ChartBarIcon />,
      description: chart === null ? '数字 1 つ' : '棒グラフ',
      keywords: `${id} ${metric.how}`,
    };
  return {
    group: id === 'changes' ? SUMMARY : metric.group,
    icon: <ListIcon />,
    description: '一覧',
    keywords: id,
  };
}
