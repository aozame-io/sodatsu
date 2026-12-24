/** sodatsu に付いてくるプラグインのうち、公開のレポートにそのまま出してよいもの。 */
import type { Plugin } from '../plugin.ts';

const shipped = new WeakSet<Plugin>();

export function ship<Data>(plugin: Plugin<Data>): Plugin<Data> {
  shipped.add(plugin);
  return plugin;
}

/** 名前ではなく中身で見る。同じ名前を付けた自作のものや、書きかえたものは、標準として扱わない */
export const isStandard = (plugin: Plugin): boolean => shipped.has(plugin);
