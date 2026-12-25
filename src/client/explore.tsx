/** さがす: 条件で絞って、残りの PR と比べる。気になった 1 本まで降りられる。 */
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
} from '@soroe/ui/preact';
import { useEffect, useRef, useState } from 'preact/hooks';

import { keysOf } from '../keys.ts';
import { median, round1 } from '../math.ts';
import { inside } from '../period.ts';
import { share } from '../plugins/shared.ts';
import { fell, long, show, spanName, spans } from '../view/metrics.ts';
import type { PullRow } from '../view/rows.ts';
import { PullList, RepoFilter, useApp, useRows } from './parts.tsx';
import { hasSection, hrefOf, titleOfSection } from './whole.tsx';

type Filter = { viewpoint: string; weight: string; result: string; when: string };
type Order = 'wait' | 'lines' | 'fails' | 'new';
const ALL: Filter = { viewpoint: '', weight: '', result: '', when: '' };
const ASKS: readonly { title: string; filter: Partial<Filter>; order: Order }[] = [
  { title: '大きい PR は待つ？', filter: { weight: '大' }, order: 'wait' },
  { title: 'テストの PR は落ちやすい？', filter: { viewpoint: 'テスト' }, order: 'fails' },
  { title: '直近で落ちたのは？', filter: { result: 'fell', when: 'last' }, order: 'fails' },
];
const ORDERS: Record<Order, { title: string; by: (pr: PullRow) => number }> = {
  wait: { title: '待ちが長い順', by: (pr) => pr.wait },
  lines: { title: '行が多い順', by: (pr) => pr.lines },
  fails: { title: 'CI 落ちが多い順', by: (pr) => (pr.fails ?? 0) + Number(pr.brokeMain === true) },
  new: { title: '新しい順', by: (pr) => pr.merged },
};
const orders = keysOf(ORDERS);
/** これより遠い点は選ばない（画面の点） */
const REACH = 28;

const log = (value: number): number => Math.log10(Math.max(1, value));
const TICKS_X = [1, 10, 100, 1000, 10_000, 100_000];
const TICKS_Y: readonly (readonly [number, string])[] = [
  [1, '1分'],
  [10, '10分'],
  [60, '1時間'],
  [600, '10時間'],
  [6000, '100時間'],
];

function Scatter({ pulls, chosen }: { pulls: readonly PullRow[]; chosen: ReadonlySet<PullRow> }) {
  const { openPull } = useApp();
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(340);
  const [near, setNear] = useState<PullRow | null>(null);
  useEffect(() => {
    const el = box.current;
    if (el === null) return undefined;
    const size = new ResizeObserver(() => setWidth(el.clientWidth));
    size.observe(el);
    return () => size.disconnect();
  }, []);
  const height = 260;
  const [left, bottom, top, right] = [48, 24, 8, 10];
  const maxX = log(Math.max(10, ...pulls.map((pr) => pr.lines)));
  const maxY = log(Math.max(10, ...pulls.map((pr) => pr.wait)));
  const x = (value: number): number => left + ((width - left - right) * log(value)) / maxX;
  const y = (value: number): number =>
    height - bottom - ((height - bottom - top) * log(value)) / maxY;
  // 指より小さい点を、いちばん近いもので選ぶ
  const find = (e: { clientX: number; clientY: number }): PullRow | null => {
    const at = box.current?.getBoundingClientRect();
    if (at === undefined) return null;
    const [best] = [...chosen]
      .map((pr) => ({
        pr,
        far: Math.hypot(x(pr.lines) - (e.clientX - at.left), y(pr.wait) - (e.clientY - at.top)),
      }))
      .filter(({ far }) => far < REACH)
      .toSorted((a, b) => a.far - b.far);
    return best?.pr ?? null;
  };
  const rest = pulls.filter((pr) => !chosen.has(pr));
  return (
    <div>
      {/* oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions -- 同じ PR は下の一覧から、キーボードでも開ける */}
      <div
        ref={box}
        class="scatter"
        onPointerMove={(e) => {
          if (e.pointerType === 'mouse') setNear(find(e));
        }}
        onPointerLeave={() => setNear(null)}
        onClick={(e) => {
          const pr = find(e);
          setNear(pr);
          if (pr !== null) openPull(pr);
        }}
      >
        <svg
          viewBox={`0 0 ${width} ${height}`}
          height={height}
          role="img"
          aria-label="PR の行数と、マージ待ちの長さ。同じ PR は下の一覧にもある"
        >
          {TICKS_Y.filter(([v]) => log(v) <= maxY).map(([v, label]) => (
            <g key={v}>
              <line class="grid" x1={left} x2={width - right} y1={y(v)} y2={y(v)} />
              <text x={left - 6} y={y(v) + 4} text-anchor="end">
                {label}
              </text>
            </g>
          ))}
          {TICKS_X.filter((v) => log(v) <= maxX).map((v) => (
            <text key={v} x={x(v)} y={height - 6} text-anchor="middle">
              {show(v)}
            </text>
          ))}
          {rest.map((pr) => (
            <circle key={pr.id} cx={x(pr.lines)} cy={y(pr.wait)} r={3} />
          ))}
          {[...chosen].map((pr) => (
            <circle
              key={pr.id}
              cx={x(pr.lines)}
              cy={y(pr.wait)}
              r={4.5}
              class={`in ${pr.firstPass === false ? 'bad' : ''} ${near === pr ? 'now' : ''}`}
            />
          ))}
        </svg>
      </div>
      <Muted>
        {near === null
          ? '横が行数、縦がマージ待ち。目盛りは 10 倍ずつ。点を押すと PR が開く'
          : `${show(near.lines)}行・待ち ${long(near.wait)}: ${near.title}`}
      </Muted>
      <div class="key">
        <span>
          <i class="mark" />
          一発で通った
        </span>
        <span>
          <i class="mark bad" />
          CI が落ちた
        </span>
        {rest.length === 0 ? null : <span>灰色は、選んでいない PR</span>}
      </div>
    </div>
  );
}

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
  other: number | null,
  put: (value: number) => string,
) => (
  <tr>
    <th scope="row">{name}</th>
    <td>{mine === null ? '—' : put(mine)}</td>
    <td>{other === null ? '—' : put(other)}</td>
  </tr>
);

function Search() {
  const { view } = useApp();
  const rows = useRows();
  const [filter, setFilter] = useState<Filter>({
    ...ALL,
    weight: rows.pulls.some((pr) => pr.weight === '大') ? '大' : '',
  });
  const [order, setOrder] = useState<Order>('wait');
  const span = spans(rows.now, view.hours);
  const picked = rows.pulls.filter(
    (pr) =>
      (filter.viewpoint === '' || pr.viewpoint === filter.viewpoint) &&
      (filter.weight === '' || pr.weight === filter.weight) &&
      (filter.result === '' || pr.firstPass === (filter.result === 'pass')) &&
      (filter.when === '' || inside(pr.merged, filter.when === 'last' ? span.last : span.prev)),
  );
  const chosen = new Set(picked);
  const rest = rows.pulls.filter((pr) => !chosen.has(pr));
  const [mine, other] = [measure(picked), measure(rest)];
  const viewpoints = [...Map.groupBy(rows.pulls, (pr) => pr.viewpoint)].toSorted(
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
        <SegmentedControl
          label="重さ"
          items={[
            { id: '', title: '全部' },
            { id: '小', title: '小' },
            { id: '中', title: '中' },
            { id: '大', title: '大' },
          ]}
          selected={filter.weight}
          onSelect={(weight) => set({ weight })}
        />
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
          <Select
            aria-label="期間"
            value={filter.when}
            onChange={(e) => set({ when: e.currentTarget.value })}
          >
            <option value="">全期間</option>
            <option value="last">直近{spanName(view.hours)}</option>
            <option value="prev">その前の{spanName(view.hours)}</option>
          </Select>
        </Grid>
      </Stack>
      <Card title={`選んだ ${picked.length} 本`}>
        <Table label="選んだ PR と、残りの PR">
          <thead>
            <tr>
              <th scope="col">中央値</th>
              <th scope="col">選んだ PR</th>
              <th scope="col">残り {rest.length} 本</th>
            </tr>
          </thead>
          <tbody>
            {compared('一発で通った割合', mine.pass, other.pass, (v) => `${show(v)}%`)}
            {compared('マージ待ち', mine.wait, other.wait, long)}
            {compared('行数', mine.lines, other.lines, (v) => `${show(v)}行`)}
          </tbody>
        </Table>
      </Card>
      {rows.direct.length === 0 ? null : (
        <Muted>
          PR を使わずに入れた変更 {rows.direct.length} 個は、ここには入っていない。{' '}
          {hasSection('direct') && view.pages.includes('report') ? (
            <Link href={hrefOf('direct')}>{titleOfSection('direct')}</Link>
          ) : null}
        </Muted>
      )}
      <Scatter pulls={rows.pulls} chosen={chosen} />
      <Stack gap="s">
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
      </Stack>
    </Stack>
  );
}
