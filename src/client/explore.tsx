/** PR を条件で絞る: 条件で絞って、残りの PR と比べる。気になった 1 本まで降りられる。 */
import {
  Button,
  Card,
  Grid,
  Link,
  Muted,
  SegmentedControl,
  Select,
  Stack,
  Table,
} from '@najimu/ui/preact';
import { useState } from 'preact/hooks';

import { keysOf } from '../keys.ts';
import { median, round1 } from '../math.ts';
import { share } from '../plugins/shared.ts';
import { fell, long, show } from '../view/metrics.ts';
import type { PullRow } from '../view/rows.ts';
import { useApp, useRows } from './context.ts';
import { rowsDuring } from './hours.ts';
import { PullList, RepoFilter } from './parts.tsx';
import { Scatter } from './scatter.tsx';
import { hasSection, hrefOf, titleOfSection } from './sections.ts';

type Filter = { viewpoint: string; weight: string; result: string };
type Order = 'wait' | 'lines' | 'fails' | 'new';
const ALL: Filter = { viewpoint: '', weight: '', result: '' };
const ASKS: readonly { title: string; filter: Partial<Filter>; order: Order }[] = [
  { title: '大きい PR は時間がかかる？', filter: { weight: '大' }, order: 'wait' },
  { title: 'テストの PR は落ちやすい？', filter: { viewpoint: 'テスト' }, order: 'fails' },
  { title: 'CI が落ちたのは？', filter: { result: 'fell' }, order: 'fails' },
];
const ORDERS: Record<Order, { title: string; by: (pr: PullRow) => number }> = {
  wait: { title: '時間がかかった順', by: (pr) => pr.wait },
  lines: { title: '行が多い順', by: (pr) => pr.lines },
  fails: { title: 'CI 落ちが多い順', by: (pr) => (pr.fails ?? 0) + Number(pr.brokeMain === true) },
  new: { title: '新しい順', by: (pr) => pr.merged },
};
const orders = keysOf(ORDERS);

const measure = (pulls: readonly PullRow[]) => ({
  pass: share(pulls.map((pr) => pr.firstPass)).value,
  wait: round1(median(pulls.map((pr) => pr.wait))),
  lines: round1(median(pulls.map((pr) => pr.lines))),
});

export function Explore() {
  return (
    <RepoFilter>
      <Search />
    </RepoFilter>
  );
}

const compared = (
  name: string,
  mine: number | null,
  /** 比べる相手が無ければ undefined */
  other: number | null | undefined,
  put: (value: number) => string,
) => (
  <tr>
    <th scope="row">{name}</th>
    <td>{mine === null ? '—' : put(mine)}</td>
    {other === undefined ? null : <td>{other === null ? '—' : put(other)}</td>}
  </tr>
);

function Search() {
  const { view, term } = useApp();
  const rows = useRows();
  const { pulls, direct } = rowsDuring(rows, term.last);
  const [filter, setFilter] = useState(ALL);
  const [order, setOrder] = useState<Order>('wait');
  const picked = pulls.filter(
    (pr) =>
      (filter.viewpoint === '' || pr.viewpoint === filter.viewpoint) &&
      (filter.weight === '' || pr.weight === filter.weight) &&
      (filter.result === '' || pr.firstPass === (filter.result === 'pass')),
  );
  const chosen = new Set(picked);
  const rest = pulls.filter((pr) => !chosen.has(pr));
  // 絞っていなければ、比べる残りが無い
  const all = filter.viewpoint === '' && filter.weight === '' && filter.result === '';
  const mine = measure(picked);
  const others = all ? undefined : measure(rest);
  const viewpoints = [...Map.groupBy(pulls, (pr) => pr.viewpoint)].toSorted(
    (a, b) => b[1].length - a[1].length,
  );
  const set = (part: Partial<Filter>): void => setFilter((now) => ({ ...now, ...part }));
  return (
    <Stack gap="xl">
      <Stack row gap="m">
        {ASKS.map((ask) => (
          <Button
            key={ask.title}
            onClick={() => {
              setFilter({ ...ALL, ...ask.filter });
              setOrder(ask.order);
            }}
          >
            {ask.title}
          </Button>
        ))}
      </Stack>
      <Stack gap="m">
        <Stack row>
          <SegmentedControl
            label="大きさ"
            items={[
              { id: '', title: '全部' },
              { id: '小', title: '小' },
              { id: '中', title: '中' },
              { id: '大', title: '大' },
            ]}
            value={filter.weight}
            onChange={(weight) => set({ weight })}
          />
        </Stack>
        <Grid column="s">
          <Select
            aria-label="種類"
            value={filter.viewpoint}
            onChange={(e) => set({ viewpoint: e.currentTarget.value })}
          >
            <option value="">どの種類も</option>
            {viewpoints.map(([name, list]) => (
              <option key={name} value={name}>
                {name}（{list.length}）
              </option>
            ))}
          </Select>
          <Select
            aria-label="結果"
            value={filter.result}
            onChange={(e) => set({ result: e.currentTarget.value })}
          >
            <option value="">通っても落ちても</option>
            <option value="pass">一発で通った</option>
            <option value="fell">CI が落ちた</option>
          </Select>
        </Grid>
      </Stack>
      <Card
        title={
          all
            ? `${term.name}に入った ${picked.length} 本`
            : `選んだ ${picked.length} 本と、残り ${rest.length} 本`
        }
        level={2}
      >
        <Table label={all ? '入った PR' : '選んだ PR と、残りの PR'}>
          <thead>
            <tr>
              <th scope="col">中央値</th>
              <th scope="col">{all ? '入った PR' : '選んだ PR'}</th>
              {all ? null : <th scope="col">残りの PR</th>}
            </tr>
          </thead>
          <tbody>
            {compared('一発で通った割合', mine.pass, others?.pass, (v) => `${show(v)}%`)}
            {compared('マージまでの時間', mine.wait, others?.wait, long)}
            {compared('行数', mine.lines, others?.lines, (v) => `${show(v)}行`)}
          </tbody>
        </Table>
      </Card>
      {direct.length === 0 ? null : (
        <Muted>
          PR を使わずに入れた変更 {direct.length} 個は、ここには入っていない。{' '}
          {hasSection('direct') && view.pages.includes('report') ? (
            <Link href={hrefOf('direct')}>{titleOfSection('direct')}</Link>
          ) : null}
        </Muted>
      )}
      <Card title="大きさと、マージまでの時間" level={2}>
        <Scatter pulls={pulls} chosen={chosen} />
      </Card>
      <Card
        title={all ? '入った PR' : '選んだ PR'}
        level={2}
        actions={
          <Select
            aria-label="並べ方"
            value={order}
            onChange={(e) => setOrder(orders.find((id) => id === e.currentTarget.value) ?? order)}
          >
            {orders.map((id) => (
              <option key={id} value={id}>
                {ORDERS[id].title}
              </option>
            ))}
          </Select>
        }
      >
        {picked.length === 0 ? (
          <Muted>当てはまる PR は無い。条件か期間を変えると出る。</Muted>
        ) : (
          <PullList
            key={`${JSON.stringify(filter)}${order}`}
            max={10}
            items={picked
              .toSorted((a, b) => ORDERS[order].by(b) - ORDERS[order].by(a))
              .map((pull) => ({
                pull,
                note:
                  order === 'lines'
                    ? `${show(pull.lines)}行`
                    : order === 'fails'
                      ? fell(pull, rows.branch)
                      : long(pull.wait),
              }))}
          />
        )}
      </Card>
    </Stack>
  );
}
