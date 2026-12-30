/** パネルの id が、どの数字の、どの見せ方か。 */
import { type MetricId, METRICS } from './metrics.ts';
import type { PanelId } from './view.ts';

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
/** 数字、その動き、リポジトリの比べのうち、どの数字のものか */
export const metricFor = (id: PanelId): MetricId | null =>
  isMetric(id) ? id : (chartOf(id) ?? reposOf(id));
