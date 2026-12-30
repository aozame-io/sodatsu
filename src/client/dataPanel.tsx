/** 表への問い合わせを 1 つ持つパネル。答えを出すのは、ここ 1 か所。 */
import { Muted, Stack } from '@najimu/ui/preact';
import { useMemo, useRef } from 'preact/hooks';

import { type Answer, answer } from '../bi/answer.ts';
import { askedFor } from '../bi/look.ts';
import type { Filter, Query } from '../bi/query.ts';
import type { Table } from '../bi/table.ts';
import { messageOf } from '../errors.ts';
import type { Term } from '../view/term.ts';
import type { PanelPlace } from '../view/view.ts';
import { useApp } from './context.ts';
import { Look } from './looks.tsx';
import { SaveMenu } from './saveMenu.tsx';

type Props = { query: Query; panel: PanelPlace; filters: readonly Filter[] };
type Got = { answer: Answer; before?: Answer; source?: { table: Table } };

export function DataPanel({ query, panel, filters }: Props) {
  const { screen, term } = useApp();
  const { tables, tz } = screen;
  const { look = 'bar', style, title = '', repo } = panel;
  const box = useRef<HTMLDivElement>(null);
  const got = useMemo((): Got | string => {
    const asked = askedFor(look, query);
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
    <Stack gap="s">
      <div ref={box}>
        <Look {...got} query={query} look={look} title={title} style={style} />
      </div>
      <div class="off-paper">
        <Stack row align="end">
          <SaveMenu
            answer={got.answer}
            source={got.source}
            title={title}
            part={() => box.current}
          />
        </Stack>
      </div>
    </Stack>
  );
}
