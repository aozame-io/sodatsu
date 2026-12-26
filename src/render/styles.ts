/** ページに入れるスタイル。1 枚で開けるように、中身を全部書く。 */
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const PAGE_CSS = `
:root{--najimu-font:"Geist","Noto Sans JP",system-ui,sans-serif}
body{margin:0}
[data-section]{scroll-margin-top:calc(var(--najimu-control-xl) + var(--najimu-space-l))}
.js #report{display:none}
.num{font-variant-numeric:tabular-nums;text-align:end}
@media print{.najimu-card,.najimu-stat{break-inside:avoid}}`;
/** ui とグラフは、自作のパネルでも使えるので全部入れる。ほかは、画面が使う部品の分だけ */
const STYLES = ['@najimu/ui/styles.css', '@najimu/charts/styles.css'];
const SCREEN_STYLES = [
  '@najimu/dashboard/styles/dashboard.css',
  '@najimu/dashboard/styles/eventTimeline.css',
  '@najimu/media/styles/carousel.css',
];

const read = (name: string): Promise<string> =>
  readFile(fileURLToPath(import.meta.resolve(name)), 'utf8');

/** screen は、触れる画面があるとき */
export async function stylesFor(screen: boolean): Promise<string> {
  const parts = await Promise.all((screen ? [...STYLES, ...SCREEN_STYLES] : STYLES).map(read));
  return `${parts.join('')}${PAGE_CSS}`;
}
