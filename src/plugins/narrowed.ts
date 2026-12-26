import type { Pull } from '../github/pulls.ts';
import type { Repo } from '../github/repo.ts';
import type { Plugin } from '../plugin.ts';
import { isStandard, ship } from './shipped.ts';

/**
 * ほかのプラグインを、条件に合う PR だけで動かす。
 * 既定ブランチの CI やリリースのように、PR ごとでないものは絞られない。
 */
export function narrowed<Data>(
  plugin: Plugin<Data>,
  name: string,
  where: (pr: Pull) => boolean,
): Plugin<Data> {
  const made: Plugin<Data> = {
    ...plugin,
    name: `${plugin.name}:${name}`,
    title: `${plugin.title ?? plugin.name}（${name}）`,
    collect: ({ repo, period }) => {
      const only: Repo = {
        ...repo,
        pulls: async () => {
          const allPulls = await repo.pulls();
          return allPulls.filter(where);
        },
      };
      return plugin.collect({ repo: only, period });
    },
  };
  return isStandard(plugin) ? ship(made) : made;
}
