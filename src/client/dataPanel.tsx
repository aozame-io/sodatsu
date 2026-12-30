/** 表への問い合わせを 1 つ持つパネル。答えを出すのは、ここ 1 か所。 */
import { Button, Muted, Stack } from '@najimu/ui/preact';
import { useMemo, useRef, useState } from 'preact/hooks';

import { type Answer, answer } from '../bi/answer.ts';
import { askedFor } from '../bi/look.ts';
import type { Filter, Query } from '../bi/query.ts';
import { apart } from '../bi/shape.ts';
import type { Table } from '../bi/table.ts';
import { messageOf } from '../errors.ts';
import { split } from '../view/narrow.ts';
import type { PanelPlace } from '../view/view.ts';
import { useApp, useHappened } from './context.ts';
import { Drill } from './drill.tsx';
import { Look } from './looks.tsx';
import { Missed } from './missed.tsx';
import { type Opened, openedOf } from './opened.ts';
import { SaveMenu } from './saveMenu.tsx';

type Props = {
  query: Query;
  panel: PanelPlace;
  /** ボード全体の絞り込み */
  filters: readonly Filter[];
  /** ボード全体を、さらに絞る */
  onNarrow?: ((filters: Filter[]) => void) | undefined;
};
type Got = { answer: Answer; source: { table: Table } };

export function DataPanel({ query, panel, filters, onNarrow }: Props) {
  const { screen, term } = useApp();
  const { tables, tz, first } = screen;
  const happened = useHappened();
  const [opened, setOpened] = useState<Opened | null>(null);
  const { look = 'bar', style, title = '', repo } = panel;
  const box = useRef<HTMLDivElement>(null);
  const got = useMemo((): Got | string => {
    const asked = askedFor(look, query);
    try {
      const now = answer(tables, asked, {
        term,
        tz,
        since: first,
        filters,
        // グラフに重ねるのは、query の compare で選んだときだけ
        ...(look === 'number' || look === 'table' ? { beside: true as const } : {}),
        ...(repo === undefined ? {} : { repo }),
      });
      return { answer: now, source: { table: now.from } };
    } catch (error) {
      return messageOf(error);
    }
  }, [tables, tz, query, look, term, filters, repo, first]);
  if (typeof got === 'string') return <Muted>{got}</Muted>;
  const { answer: now } = got;
  const all = [
    ...new Set(now.series.flatMap(({ rows, before }) => (before === true ? [] : rows.flat()))),
  ];
  return (
    <Stack gap="s">
      <Missed filters={split(now.from, filters).misses} />
      <div ref={box}>
        <Look
          {...got}
          query={askedFor(look, query)}
          look={look}
          title={title}
          happened={happened}
          style={style}
          onOpen={(rows) => setOpened(openedOf(now, rows))}
        />
      </div>
      {now.notes.map((note) => (
        <Muted key={note}>{note}</Muted>
      ))}
      {all.length === 0 ? null : (
        <div class="off-paper">
          <Stack row align="between">
            <Button
              size="s"
              emphasis="quiet"
              aria-label={`「${title}」の元の行を見る`}
              onClick={() => setOpened({ rows: all, group: null })}
            >
              元の行を見る
            </Button>
            <SaveMenu
              answer={query.compare === true ? now : apart(now).now}
              source={got.source}
              title={title}
              part={() => box.current}
            />
          </Stack>
        </div>
      )}
      {opened === null ? null : (
        <Drill
          answer={now}
          opened={opened}
          {...(onNarrow === undefined
            ? {}
            : {
                onNarrow: (more: Filter[]) => {
                  setOpened(null);
                  onNarrow(more);
                },
              })}
          onClose={() => setOpened(null)}
        />
      )}
    </Stack>
  );
}
