/** 選べる長さごとに違う所だけを、長さの数だけ書き出す。画面は、選んだ長さのものだけを見せる。 */
import { chartsJa } from '@najimu/charts/preact';
import { ja, Stack, UiProvider } from '@najimu/ui/preact';
import { type ComponentChild, type ComponentProps, h } from 'preact';
import { renderToString } from 'preact-render-to-string';

export const WORDS: ComponentProps<typeof UiProvider>['words'] = { ja: [ja, chartsJa] };
type Version = { hours: number; nodes: readonly ComponentChild[] };

const textOf = (node: ComponentChild): string =>
  renderToString(h(UiProvider, { locale: 'ja-JP', words: WORDS }, node));

/** 同じ中身の長さをまとめ、違うものだけを分ける。最初のものが、レポートの長さ */
function choose(versions: readonly { hours: number; node: ComponentChild }[]): ComponentChild {
  const [first] = versions;
  const same = [...Map.groupBy(versions, ({ node }) => textOf(node)).values()];
  if (first === undefined || same.length === 1) return first?.node ?? null;
  return same.map((group) =>
    h(
      'div',
      {
        'data-terms': group.map(({ hours }) => hours).join(' '),
        // JavaScript が動かなくても、レポートの長さのものだけが出る
        hidden: !group.some(({ hours }) => hours === first.hours),
      },
      group[0]?.node,
    ),
  );
}

/** 並びの数が同じなら 1 つずつ見くらべ、同じものは 1 回だけ書く。数が違えば、全部を分ける */
export function byTerm(standard: Version, others: readonly Version[]): ComponentChild[] {
  const all = [standard, ...others];
  if (all.every(({ nodes }) => nodes.length === standard.nodes.length))
    return standard.nodes.map((_, i) =>
      choose(all.map(({ hours, nodes }) => ({ hours, node: nodes[i] }))),
    );
  return [
    choose(all.map(({ hours, nodes }) => ({ hours, node: h(Stack, { gap: 'm' }, ...nodes) }))),
  ];
}
