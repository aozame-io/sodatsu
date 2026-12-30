/** いまの状況: main の CI、開いている PR、今日のマージ。Worker で配っているときだけ出す。 */
import {
  Badge,
  Button,
  Card,
  type Column,
  DataTable,
  Grid,
  Link,
  List,
  Muted,
  Notice,
  Stack,
  Stat,
} from '@najimu/ui/preact';
import { useEffect, useState } from 'preact/hooks';

import { type Check, EVERY, type LiveNow, type LiveRepo } from '../live/state.ts';
import { DAY } from '../time.ts';
import { clock, date } from '../view/metrics.ts';
import { useApp, useRepoName } from './context.ts';
import { type Live, useLive } from './useLive.ts';
import { useNarrow } from './useNarrow.ts';

const CHECKS: Record<Check, { tone: 'danger' | 'success' | 'neutral'; text: string }> = {
  failing: { tone: 'danger', text: '落ちている' },
  running: { tone: 'neutral', text: '実行中' },
  passing: { tone: 'success', text: '通っている' },
  none: { tone: 'neutral', text: 'CI なし' },
};
function CheckBadge({ check }: { check: Check }) {
  return <Badge tone={CHECKS[check].tone}>{CHECKS[check].text}</Badge>;
}

/** これより古ければ、いまの数字とは言わない */
const OLD = 5 * EVERY;
/** 「いま」を、受け取ってからの時間で進める */
function useAge({ answer, gotAt }: Live): number | null {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), EVERY / 6);
    return () => clearInterval(timer);
  }, []);
  if (typeof answer?.at !== 'number') return null;
  return answer.now - answer.at + Math.max(0, now - gotAt);
}
const ago = (age: number): string =>
  age < EVERY ? '1分以内' : `${Math.floor(age / EVERY).toLocaleString('ja-JP')}分前`;

const mergedText = ({ merged }: LiveNow): string => (merged >= 100 ? '100以上' : String(merged));
/** CI を見たのが一部だけなら、そう言う */
const partOf = ({ open, seen }: LiveNow): { hint?: string } =>
  seen < open ? { hint: `新しく動いた ${seen}本のうち` } : {};

function One({ now }: { now: LiveNow }) {
  const { screen } = useApp();
  const { release, pulls } = now;
  const part = partOf(now);
  const busy = (pulls ?? []).filter(({ check }) => check === 'failing' || check === 'running');
  return (
    <Stack gap="l">
      <span>
        {now.branch} の CI <CheckBadge check={now.main} />
      </span>
      <Grid column="s">
        <Stat label="開いている PR" value={`${now.open}本`} />
        <Stat label="CI 実行中の PR" value={`${now.running}本`} {...part} />
        <Stat
          label="CI が落ちている PR"
          value={`${now.failing}本`}
          tone={now.failing > 0 ? 'danger' : 'neutral'}
          {...part}
        />
        <Stat
          label="24時間でマージ"
          value={`${now.merged}本`}
          {...(now.merged >= 100 ? { hint: 'ここまでしか数えない' } : {})}
        />
      </Grid>
      {busy.length === 0 ? null : (
        <List
          label="CI が落ちているか、実行中の PR"
          items={busy.map((pull) => ({ id: String(pull.number), pull }))}
        >
          {({ pull }) => (
            <span>
              <CheckBadge check={pull.check} />{' '}
              <Link href={`https://github.com/${screen.repo ?? ''}/pull/${pull.number}`}>
                #{pull.number} {pull.title}
              </Link>
            </span>
          )}
        </List>
      )}
      {release === null ? null : (
        <Muted>
          最後のリリースは {release.tag}（{date(release.at, screen.tz)}{' '}
          {clock(release.at, screen.tz)}）
        </Muted>
      )}
    </Stack>
  );
}

type Row = LiveRepo & { id: string; name: string; href: string };
const nameOf = ({ name, href }: Row) => <Link href={href}>{name}</Link>;
const mainOf = ({ now }: Row) =>
  now === null ? <Muted>読めない</Muted> : <CheckBadge check={now.main} />;
const cell =
  (text: (now: LiveNow) => string | number) =>
  ({ now }: Row): string =>
    now === null ? '—' : String(text(now));
const WIDE: Column<Row>[] = [
  { id: 'name', title: 'リポジトリ', cell: nameOf },
  { id: 'main', title: '既定ブランチの CI', nowrap: true, cell: mainOf },
  { id: 'open', title: '開いている PR', end: true, cell: cell(({ open }) => open) },
  { id: 'running', title: 'CI 実行中', end: true, cell: cell(({ running }) => running) },
  { id: 'failing', title: 'CI 落ち', end: true, cell: cell(({ failing }) => failing) },
  { id: 'merged', title: '24時間でマージ', end: true, cell: cell(mergedText) },
];
/** スマホの幅では、PR の数を 1 列にまとめる */
const NARROW: Column<Row>[] = [
  { id: 'name', title: 'リポジトリ', cell: nameOf },
  {
    id: 'now',
    title: 'いま',
    end: true,
    cell: (row) => (
      <Stack gap="s">
        <div class="unbroken">{mainOf(row)}</div>
        {row.now === null ? null : (
          <span>
            <span class="unbroken">PR {row.now.open}本</span>
            {row.now.failing === 0 ? null : (
              <span class="unbroken">、CI 落ち {row.now.failing}本</span>
            )}
          </span>
        )}
      </Stack>
    ),
  },
];

function Many({ repos }: { repos: readonly LiveRepo[] }) {
  const { links } = useApp();
  const short = useRepoName();
  const narrow = useNarrow();
  return (
    <DataTable
      label="リポジトリごとの、いまの状況"
      rows={repos.map((one) => ({
        ...one,
        id: one.repo,
        name: short(one.repo),
        href: links.repos.find(({ name }) => name === one.repo)?.href ?? '',
      }))}
      columns={narrow ? NARROW : WIDE}
    />
  );
}

function Body({ live }: { live: Live }) {
  const { screen } = useApp();
  const { answer, failed } = live;
  if (answer === null)
    return <Muted>{failed ? 'いまの状況を読めない。少し待って、また読む。' : '読んでいる…'}</Muted>;
  if (answer.at === null)
    return (
      <Muted>
        {answer.failedAt === null
          ? 'まだ GitHub を読んでいない。1 分ほどで出る。'
          : 'GitHub を読めていない。次の 1 分で、また読む。'}
      </Muted>
    );
  if (screen.repo === null) return <Many repos={answer.repos} />;
  const now = answer.repos.find(({ repo }) => repo === screen.repo)?.now ?? null;
  return now === null ? <Muted>このリポジトリは、いまは読めない。</Muted> : <One now={now} />;
}

export function LiveCard() {
  const { screen } = useApp();
  const live = useLive();
  const age = useAge(live);
  const { answer } = live;
  const at = answer?.at ?? null;
  const day = at !== null && age !== null && age > DAY ? `${date(at, screen.tz)} ` : '';
  return (
    <Stack gap="l">
      {answer !== null && answer.report > screen.now ? (
        <Notice
          title="新しいレポートが出ている"
          actions={<Button onClick={() => location.reload()}>読み直す</Button>}
        >
          下の数字は {date(screen.now, screen.tz)} {clock(screen.now, screen.tz)} 時点のもの。
        </Notice>
      ) : null}
      <Card title="いまの状況" level={2}>
        <Stack gap="l">
          {at === null || age === null ? null : age > OLD ? (
            <Notice tone="warning">
              {ago(age)}（{day}
              {clock(at, screen.tz)}）から更新できていない。いまの数字とは違うことがある。
            </Notice>
          ) : (
            <Muted>
              {clock(at, screen.tz)} 時点（{ago(age)}）。1 分ごとに変わる。
            </Muted>
          )}
          <Body live={live} />
        </Stack>
      </Card>
    </Stack>
  );
}
