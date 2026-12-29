/** 「リリースの中身」のタグの数を、git のクローンから別に数え直して比べる（確かめたら消す）。出すのは件数だけ */
import { $ } from 'bun';

type Cell = string | number | null;
type Panel = {
  type: string;
  label?: string;
  value?: Cell;
  hint?: string;
  unit?: string;
  rows?: Cell[][];
};
type Summary = { repos: { sections: { title: string; panels: Panel[] }[] }[] };
type Pull = { number: number; mergedAt: string | null; createdAt: string };

const DAY = 86_400_000;
const target = process.env['TARGET'] ?? '';
const median = (values: number[]): number => {
  const s = values.toSorted((a, b) => a - b);
  const half = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? (s[half] ?? 0) : ((s[half - 1] ?? 0) + (s[half] ?? 0)) / 2;
};
const same = (what: string, report: unknown, own: unknown): void => {
  const mark = JSON.stringify(report) === JSON.stringify(own) ? '同じ' : '★違う';
  console.log(
    `${mark} ${what}: レポート ${JSON.stringify(report)} / 数え直し ${JSON.stringify(own)}`,
  );
};

// 注釈つきのタグは、指すコミットの時刻（*committerdate）を見る
const refs =
  await $`git -C clone for-each-ref refs/tags ${'--format=%(refname:short)|%(*committerdate:unix)|%(committerdate:unix)|%(*objectname)%(objectname)'}`.text();
const tags = refs
  .trim()
  .split('\n')
  .map((line) => {
    const [name = '', pointed = '', own = '', sha = ''] = line.split('|');
    return { name, at: Number(pointed || own) * 1000, sha: sha.slice(0, 40) };
  })
  .toSorted((a, b) => a.at - b.at);
const history = await $`git -C clone rev-list HEAD`.text();
const main = new Set(history.trim().split('\n'));
const away = new Set(tags.filter(({ sha }) => !main.has(sha)).map(({ sha }) => sha)).size;
const tied = tags.length - new Set(tags.map(({ at }) => at)).size;
console.log(`タグ ${tags.length}、既定ブランチに無いコミット ${away}、同じ時刻のタグ ${tied}`);

// oxlint-disable-next-line typescript/no-unsafe-assignment -- 自分で書き出したファイルを読む
const summary: Summary = await Bun.file('report/summary.json').json();
const panels =
  summary.repos[0]?.sections.find(({ title }) => title === 'リリースの中身')?.panels ?? [];
const stat = (label: string): Panel | undefined => panels.find((p) => p.label === label);
const rows = panels.find(({ type }) => type === 'table')?.rows ?? [];
console.log(`説明: ${stat('リリース')?.hint ?? 'なし'}`);
const unread = Number(/読んでいないもの (\d+) 個/u.exec(stat('リリース')?.hint ?? '')?.[1] ?? 0);
same(
  'リリースの数（読んでいないものも足す）',
  Number(stat('リリース')?.value) + unread,
  tags.length,
);
const steps = tags.slice(1).map(({ at }, i) => (at - (tags[i]?.at ?? 0)) / DAY);
// 読んだ PR の期間が短いと、レポートは時間で出す
const unit = stat('リリースの間隔')?.unit;
const each = median(steps) * (unit === '時間' ? 24 : 1);
same(`間隔の中央値（${unit}）`, stat('リリースの間隔')?.value, Math.round(each * 10) / 10);

const newest = tags.toReversed().slice(0, 15);
const listed = new Map(rows.map((row) => [String(row[0]).replace('（プレ）', ''), row]));
same(
  '新しい 15 個のうち表にある',
  newest.filter(({ name }) => listed.has(name)).length,
  newest.length,
);

const text = await Bun.file(`data/${target.replace('/', '--')}/pulls.jsonl`).text();
const pulls = text
  .trim()
  .split('\n')
  // oxlint-disable-next-line typescript/no-unsafe-return -- 自分で書き出したファイルを読む
  .map((line): Pull => JSON.parse(line));
const merged = pulls.flatMap(({ mergedAt }) => (mergedAt === null ? [] : [Date.parse(mergedAt)]));
// これより前は、読んでいない PR があるかもしれない
const first = Math.min(...pulls.map(({ createdAt }) => Date.parse(createdAt)));
const own = newest.map(({ name, at }) => {
  const from = tags[tags.findIndex((tag) => tag.name === name) - 1]?.at ?? 0;
  const count = merged.filter((time) => time > from && time <= at).length;
  return { name, day: new Date(at).toISOString().slice(0, 10), count: from < first ? null : count };
});
same('PR の数が違う行', own.filter(({ name, count }) => listed.get(name)?.[2] !== count).length, 0);
const dayOf = (name: string): string => String(listed.get(name)?.[1]).replaceAll('/', '-');
same('日付が違う行', own.filter(({ name, day }) => dayOf(name) !== day).length, 0);
console.log(`日付の形: ${dayOf(newest[0]?.name ?? '')} / ${own[0]?.day}`);
console.log(
  `読んだ PR ${pulls.length}（入った ${merged.length}）、PR を数えた行 ${own.filter(({ count }) => count !== null).length}`,
);
