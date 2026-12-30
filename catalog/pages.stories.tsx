/** ページ 1 枚ずつ。左の一覧と見出しの帯は、Najimu の AppLayout がそのまま出すので載せない。 */
import type { Meta, StoryObj } from '@soroe/soroe';

import { BoardView } from '../src/client/board.tsx';
import { Digest } from '../src/client/digest.tsx';
import { Explore } from '../src/client/explore.tsx';
import { FixedBoard } from '../src/client/fixedBoard.tsx';
import { RepoDigest } from '../src/client/repoDigest.tsx';
import { TimelineView } from '../src/client/timeline.tsx';

const meta = {
  title: '画面/ページ',
  // 横から出す PR の中身は 1 ページに 1 つなので、並べたページは作らない
  tags: ['!autodocs'],
} satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

const PHONE = { viewport: { value: '360-780', isRotated: false } };
const overview = { sample: 'many' };
const empty = { sample: 'empty' };

export const 概要: Story = { render: () => <Digest /> };
export const 概要スマホ: Story = { ...概要, name: '概要（スマホの幅）', globals: PHONE };
export const 概要PRなし: Story = {
  ...概要,
  name: '概要（PR がまだ無い）',
  parameters: empty,
};
export const まとめの概要: Story = { render: () => <RepoDigest />, parameters: overview };
export const まとめの概要スマホ: Story = {
  ...まとめの概要,
  name: 'まとめの概要（スマホの幅）',
  globals: PHONE,
};
export const 時間の順: Story = { name: 'PR（時間の順）', render: () => <TimelineView /> };
export const 時間の順まとめ: Story = {
  ...時間の順,
  name: 'PR（時間の順、まとめ）',
  parameters: overview,
};
export const 条件で絞る: Story = { name: 'PR（条件で絞る）', render: () => <Explore /> };
export const ボード: Story = { render: () => <BoardView hash="#board" /> };
export const ボードスマホ: Story = { ...ボード, name: 'ボード（スマホの幅）', globals: PHONE };
export const ボードまとめ: Story = { ...ボード, name: 'ボード（まとめ）', parameters: overview };
export const 見るだけのボード: Story = { render: () => <FixedBoard hash="#board" /> };
