/** ページに入れるスタイル。1 枚で開けるように、中身を全部書く。 */
import { readdir, readFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const PAGE_CSS = `
:root{--najimu-font:"Geist","Noto Sans JP",system-ui,sans-serif}
body{margin:0}
[data-section]{scroll-margin-top:calc(var(--najimu-control-xl) + var(--najimu-space-l))}
/* 触れる画面では、左の一覧と右の目次がある */
.js #report,.js .plain{display:none}
.num{font-variant-numeric:tabular-nums;text-align:end}
.words{text-align:start}
td.words{white-space:pre-line}
td.words:not(.short){min-width:16em;overflow-wrap:anywhere}
td.short{white-space:nowrap}
/* 印刷では、たたんだ節も読めるようにする */
@media print{[data-section]>details::details-content{block-size:auto;content-visibility:visible}}
@media print{.najimu-card,.najimu-stat{break-inside:avoid}}`;
const UI = '@najimu/ui/styles.css';
const ALL_CHARTS = '@najimu/charts/styles.css';
const SCREEN_STYLES = [
  '@najimu/dashboard/styles/widgetDashboard.css',
  '@najimu/dashboard/styles/eventTimeline.css',
];

const pathOf = (name: string): string => fileURLToPath(import.meta.resolve(name));
const read = (name: string): Promise<string> => readFile(pathOf(name), 'utf8');

/** 軸や凡例など、どのグラフのファイルにも同じものが入っている部分 */
const SHARED = 'najimu-chart';
const partsIn = (text: string): Set<string> =>
  new Set([...text.matchAll(/najimu-[a-zA-Z]+/gu)].map(([name]) => name));
/** CSS では、クラスだけを見る。色の変数（--najimu-chart-1 など）は、部品の名前ではない */
const partsOf = (css: string): Set<string> =>
  new Set([...css.matchAll(/\.(najimu-[a-zA-Z]+)/gu)].map((found) => found[1] ?? ''));

/** グラフごとのスタイル。own は、そのファイルにだけある部品の名前 */
async function readCharts() {
  const found = await readdir(dirname(pathOf('@najimu/charts/styles/barChart.css')));
  const names = found.filter((name) => name.endsWith('.css')).toSorted();
  const files = await Promise.all(
    names.map(async (name) => {
      const css = await read(`@najimu/charts/styles/${name}`);
      return { css, parts: partsOf(css) };
    }),
  );
  return files.map(({ css, parts }) => ({
    css,
    shared: parts.has(SHARED),
    own: [...parts].filter((part) => files.filter((file) => file.parts.has(part)).length === 1),
  }));
}
let charts: ReturnType<typeof readCharts> | undefined;

/**
 * グラフのスタイルを、used に出てくる部品の分だけにする。自作のパネルはどのグラフも使えるので、決め打ちにしない。
 * 共通の部分はファイルごとに入っているので、種類が多くて全部入りより大きくなるときは、全部入りを使う。
 */
export async function chartStyles(used: string): Promise<string> {
  const parts = partsIn(used);
  const [files, all] = await Promise.all([(charts ??= readCharts()), read(ALL_CHARTS)]);
  const picked = files.filter(({ own }) => own.some((part) => parts.has(part)));
  // 棒と折れ線は共通の部分だけで描くので、own が無い
  const plain = parts.has(SHARED) && !picked.some(({ shared }) => shared);
  const css = [
    ...picked.map((file) => file.css),
    ...(plain ? [await read('@najimu/charts/styles/barChart.css')] : []),
  ].join('');
  return css.length < all.length ? css : all;
}

/** used は、ページの中身と画面のプログラム。screen は、触れる画面があるとき */
export async function stylesFor(used: string, screen: boolean): Promise<string> {
  const [ui, chart, ...rest] = await Promise.all([
    read(UI),
    chartStyles(used),
    ...(screen ? SCREEN_STYLES : []).map(read),
  ]);
  return `${ui}${chart}${rest.join('')}${PAGE_CSS}`;
}
