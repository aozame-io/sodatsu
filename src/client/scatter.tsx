/** PR の散布図。横が大きさ、縦がマージまでの時間。 */
import { Muted } from '@soroe/ui/preact';
import { useEffect, useRef, useState } from 'preact/hooks';

import { long, show } from '../view/metrics.ts';
import type { PullRow } from '../view/rows.ts';
import { useApp } from './context.ts';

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

export function Scatter({
  pulls,
  chosen,
}: {
  pulls: readonly PullRow[];
  chosen: ReadonlySet<PullRow>;
}) {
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
