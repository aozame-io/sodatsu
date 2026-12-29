/** まとめのページの概要: どのリポジトリが遅くなったかを 1 枚ずつ並べる。 */
import { Badge, Card, Grid, Heading, Link, Muted, Stack } from '@najimu/ui/preact';

import { show, spanName } from '../view/metrics.ts';
import { type Pace, type Summary, summaryOf } from '../view/summary.ts';
import { Lines } from './compared.tsx';
import { useApp, useRepoName } from './context.ts';
import { PACE } from './paceWords.ts';
import { SpanPicker } from './parts.tsx';

const PACE_BADGE: Record<Pace, { tone: 'danger' | 'success' | 'neutral'; text: string }> = {
  slower: { tone: 'danger', text: '遅くなった' },
  faster: { tone: 'success', text: '速くなった' },
  same: { tone: 'neutral', text: '変わらない' },
  unknown: { tone: 'neutral', text: '比べられない' },
};
const ORDER: readonly Pace[] = ['slower', 'faster', 'same', 'unknown'];
/** 名前を並べるのは 3 つまで。それより多ければ数で言う */
const namesOf = (names: readonly string[]): string =>
  names.length > 3 ? `${names.length} つのリポジトリ` : names.join('、');

function overall(all: readonly { name: string; summary: Summary }[]): string {
  const of = (pace: Pace): string[] =>
    all.filter(({ summary }) => summary.pace === pace).map(({ name }) => name);
  const [slower, faster] = [of('slower'), of('faster')];
  if (slower.length > 0)
    return `${namesOf(slower)} で、マージまでが遅くなった${faster.length === 0 ? '' : `。${namesOf(faster)} は速くなった`}`;
  if (faster.length > 0) return `${namesOf(faster)} で、マージまでが速くなった`;
  return of('unknown').length === all.length ? PACE.unknown : PACE.same;
}

const badOf = ({ speed, moved }: Summary): number =>
  [...speed, ...moved].filter(({ finding }) => finding?.tone === 'bad').length;

/** 遅くなったリポジトリから並べ、くわしくはそのページで見る */
export function RepoDigest() {
  const { screen, view, links } = useApp();
  const nameOf = useRepoName();
  const all = screen.members
    .map((member) => ({ member, name: nameOf(member.repo), summary: summaryOf(member, view) }))
    .toSorted(
      (a, b) =>
        ORDER.indexOf(a.summary.pace) - ORDER.indexOf(b.summary.pace) ||
        badOf(b.summary) - badOf(a.summary),
    );
  const span = spanName(view.hours);
  return (
    <Stack gap="xl">
      <Stack gap="s">
        <Heading level={1}>{overall(all)}</Heading>
        <Muted>
          直近{span}と、その前の{span}で、PR を開いてからマージまでの中央値を比べた。
        </Muted>
      </Stack>
      <SpanPicker />
      <Grid column="l">
        {all.map(({ member, name, summary: { pace, speed, moved } }) => {
          const [wait, ...rest] = speed;
          const [top] = member.spent;
          const { tone, text } = PACE_BADGE[pace];
          const changed = rest.filter(({ finding }) => finding !== null && finding.tone !== 'thin');
          return (
            <Card
              key={member.repo}
              title={
                <Link href={links.repos.find((one) => one.name === member.repo)?.href ?? ''}>
                  {name}
                </Link>
              }
              level={2}
              actions={<Badge tone={tone}>{text}</Badge>}
            >
              <Stack gap="m">
                <Lines
                  label={name}
                  items={[...(wait === undefined ? [] : [wait]), ...changed, ...moved]}
                  branch={member.branch}
                />
                {top === undefined ? null : (
                  <Muted>
                    マージまでにいちばん長かったのは「{top.state}」（全期間の {show(top.share)}%）
                  </Muted>
                )}
              </Stack>
            </Card>
          );
        })}
      </Grid>
    </Stack>
  );
}
