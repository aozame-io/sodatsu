/** 表への問い合わせを 1 つ持つパネル。答えを出すのは、ここ 1 か所。 */
import { Muted } from '@najimu/ui/preact';
import { useMemo } from 'preact/hooks';

import { type Answer, answer } from '../bi/answer.ts';
import type { Filter, Query } from '../bi/query.ts';
import type { Table } from '../bi/table.ts';
import { messageOf } from '../errors.ts';
import type { Term } from '../view/term.ts';
import type { PanelPlace } from '../view/view.ts';
import { useApp } from './context.ts';
import { Look } from './looks.tsx';

type Props = { query: Query; panel: PanelPlace; filters: readonly Filter[] };
type Got = { answer: Answer; before?: Answer; source?: { table: Table } };

export function DataPanel({ query, panel, filters }: Props) {
  const { screen, term } = useApp();
  const { tables, tz } = screen;
  const { look = 'bar', style, title = '', repo } = panel;
  const got = useMemo((): Got | string => {
    // 数字 1 つなら、分けずに全部を数える。分け方は、グラフに戻したときのために残しておく
    const { by: _, split: __, ...whole } = query;
    const asked = look === 'number' ? whole : query;
    const ask = (when: Term): Answer =>
      answer(tables, asked, {
        term: when,
        tz,
        filters,
        ...(repo === undefined ? {} : { repo }),
      });
    const table = tables.find(({ id }) => id === query.table);
    try {
      return {
        answer: ask(term),
        ...(table?.time === undefined ? {} : { before: ask({ ...term, last: term.prev }) }),
        ...(table === undefined ? {} : { source: { table } }),
      };
    } catch (error) {
      return messageOf(error);
    }
  }, [tables, tz, query, look, term, filters, repo]);
  if (typeof got === 'string') return <Muted>{got}</Muted>;
  return (
    <Look
      {...got}
      query={query}
      look={look}
      title={title}
      {...(style === undefined ? {} : { style })}
    />
  );
}
