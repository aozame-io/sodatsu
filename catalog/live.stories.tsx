import type { Meta, StoryObj } from '@soroe/soroe';

import { LiveCard } from '../src/client/live.tsx';
import { type LiveAnswer, type LiveNow, LIVE_PATH } from '../src/live/state.ts';
import { HOUR } from '../src/time.ts';
import { LINKS, LONG, NOW } from './sample.ts';

const calm: LiveNow = {
  branch: 'main',
  main: 'passing',
  open: 0,
  seen: 0,
  running: 0,
  failing: 0,
  merged: 0,
  release: null,
  pulls: [],
};
const busy: LiveNow = {
  ...calm,
  main: 'failing',
  open: 24,
  seen: 20,
  running: 1,
  failing: 2,
  merged: 100,
  release: { tag: 'v1.4.0', at: NOW - 5 * HOUR },
  pulls: [
    { number: 91, title: '検索を直す', check: 'failing' },
    { number: 92, title: LONG, check: 'failing' },
    { number: 93, title: '一覧を足す', check: 'running' },
  ],
};
const answer = (now: LiveNow | null, more: Partial<LiveAnswer> = {}): LiveAnswer => ({
  at: NOW,
  failedAt: null,
  now: NOW + 20_000,
  report: NOW,
  repos: LINKS.repos.map(({ name }, i) => ({ repo: name, now: i === 0 ? now : calm })),
  ...more,
});

/** 配信の答えを、作り物に替える。null なら読めない */
const answering = (given: LiveAnswer | null) => (): (() => void) => {
  const { fetch: real } = globalThis;
  const fake = (...asked: Parameters<typeof fetch>): Promise<Response> => {
    if (asked[0] !== LIVE_PATH) return real(...asked);
    return Promise.resolve(
      given === null ? new Response('', { status: 503 }) : Response.json(given),
    );
  };
  globalThis.fetch = Object.assign(fake, real);
  return () => {
    globalThis.fetch = real;
  };
};

/** 見るだけの配信で、概要の上に出るもの。1 分ごとに読み直す。 */
const meta = {
  title: '画面/いまの状況',
  component: LiveCard,
  // 答えを差し替えるので、1 つずつ見せる
  tags: ['!autodocs'],
} satisfies Meta<typeof LiveCard>;
export default meta;
type Story = StoryObj<typeof meta>;

export const 落ちている: Story = { beforeEach: answering(answer(busy)) };
export const 数字が0: Story = { name: '数字が 0', beforeEach: answering(answer(calm)) };
export const まとめ: Story = {
  parameters: { sample: 'many' },
  beforeEach: answering(answer(busy)),
};
export const 古いまま: Story = {
  beforeEach: answering(answer(busy, { now: NOW + 3 * HOUR, failedAt: NOW + 2 * HOUR })),
};
export const 新しいレポートがある: Story = {
  beforeEach: answering(answer(calm, { report: NOW + HOUR })),
};
export const 読めない: Story = { beforeEach: answering(null) };
