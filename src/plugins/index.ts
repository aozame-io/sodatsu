import type { Plugin } from '../plugin.ts';
import { agentPulls } from './agentPulls.ts';
import { ciFalls } from './ciFalls.ts';
import { ciTime } from './ciTime.ts';
import { cycleTime } from './cycleTime.ts';
import { delivery } from './delivery.ts';
import { outcome } from './outcome.ts';
import { output } from './output.ts';
import { people } from './people.ts';
import { requests } from './requests.ts';
import { review } from './review.ts';
import { rework } from './rework.ts';
import { size } from './size.ts';
import { velocity } from './velocity.ts';

const all: readonly Plugin[] = [
  output,
  velocity,
  cycleTime,
  review,
  delivery,
  rework,
  ciFalls,
  ciTime,
  agentPulls,
  size,
  requests,
  people,
  outcome,
];
const known = new WeakSet<Plugin>(all);

/** 標準のプラグイン。without に名前を書くと外せる */
export const standard = ({ without = [] }: { without?: readonly string[] } = {}): Plugin[] =>
  all.filter((plugin) => !without.includes(plugin.name));

/** 名前ではなく中身で見る。標準と同じ名前を付けた自作のものは、標準として扱わない */
export const isStandard = (plugin: Plugin): boolean => known.has(plugin);

export { agentPulls, ciFalls, ciTime, cycleTime, delivery, outcome, output, people, requests, review, rework, size, velocity };
