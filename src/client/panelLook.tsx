/** 表から作ったパネルの、見せ方の設定。どれが合うかを言うために、いまの答えを見る。 */
import { Muted } from '@najimu/ui/preact';
import { useMemo } from 'preact/hooks';

import { answer } from '../bi/answer.ts';
import { lookOf } from '../bi/look.ts';
import type { Query } from '../bi/query.ts';
import { styleFrom } from '../bi/style.ts';
import { messageOf } from '../errors.ts';
import type { PanelChange } from '../view/boards.ts';
import type { PanelPlace } from '../view/view.ts';
import { useApp } from './context.ts';
import { LookSettings } from './lookSettings.tsx';

type Props = { panel: PanelPlace; query: Query; onChange: (change: PanelChange) => void };
export function PanelLook({ panel: { look = 'bar', style, width }, query, onChange }: Props) {
  const { screen, term } = useApp();
  const { tables, tz } = screen;
  const got = useMemo(() => {
    try {
      return answer(tables, query, { term, tz });
    } catch (error) {
      return messageOf(error);
    }
  }, [tables, tz, query, term]);
  const table = tables.find(({ id }) => id === query.table);
  if (typeof got === 'string') return <Muted>{got}</Muted>;
  return (
    <LookSettings
      look={look}
      answer={got}
      query={query}
      source={table === undefined ? undefined : { table }}
      style={styleFrom(style)}
      onLook={(next) =>
        onChange({
          look: next,
          // 数字 1 つの幅では、グラフも表も狭い
          ...(lookOf(next).drops !== 'both' && (width ?? 1) < 2 ? { width: 2 } : {}),
        })
      }
      onStyle={(next) => onChange({ style: next })}
    />
  );
}
