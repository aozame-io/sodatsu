/** めくる: 変わったことを、分類ごとに 1 枚ずつ。上から読まなくても、大きい順に分かる。 */
import { Carousel } from '@najimu/media/preact';
import { Badge, Card, List, Link, Muted, Stack, Stat } from '@najimu/ui/preact';
import type { ComponentChildren } from 'preact';

import type { Compared } from '../view/compare.ts';
import { rowsIn } from '../view/merge.ts';
import { show, spanName, spans, titleOf } from '../view/metrics.ts';
import type { Screen } from '../view/screen.ts';
import { type Theme, themesOf } from '../view/themes.ts';
import { AppContext, useApp, useRepoName } from './context.ts';
import { HalfBars, PullList, ToneBadge } from './parts.tsx';
import { hasSection, hrefOf, titleOfSection } from './sections.ts';
import { TONES } from './tones.ts';

function headline({ metric, last, prev }: Compared, branch: string): string {
  const title = titleOf(metric, branch);
  if (last.value === null || prev.value === null) return title;
  const up = last.value > prev.value;
  if (metric.kind === 'percent')
    return `${title}が、${show(Math.abs(last.value - prev.value))}ポイント${up ? '増えた' : '減った'}`;
  // 片方が 0 だと、何倍とも言えない
  if (last.value === 0 || prev.value === 0) return `${title}が${up ? '増えた' : '減った'}`;
  const times = up ? last.value / prev.value : prev.value / last.value;
  return up ? `${title}が、${show(times)}倍になった` : `${title}が、${show(times)}分の1になった`;
}

const amounts = ({ metric, last, prev }: Compared): string =>
  `${prev.value === null ? '—' : show(prev.value)} → ${last.value === null ? '—' : show(last.value)}${metric.unit}`;

function Lines({ label, items }: { label: string; items: readonly Compared[] }) {
  const { branch } = useApp().screen;
  return (
    <List label={label} items={items.map((item) => ({ id: item.metric.id, item }))}>
      {({ item }) => (
        <div class="item">
          <span>{titleOf(item.metric, branch)}</span>
          <Stack row gap="m">
            <span class="digits">{amounts(item)}</span>
            {item.finding === null ? null : <ToneBadge tone={item.finding.tone} />}
          </Stack>
        </div>
      )}
    </List>
  );
}

/** くわしい数字のある節へのリンク */
function More({ plugins }: { plugins: readonly (string | undefined)[] }) {
  const { screen, view, links } = useApp();
  // まとめのページでは、そのリポジトリのページの節へ行く
  const file = links.repos.find(({ name }) => name === screen.repo)?.href ?? '';
  const found = [...new Set(plugins)].filter(
    (name): name is string =>
      name !== undefined && hasSection(name) && screen.choices.shown.includes(name),
  );
  if (found.length === 0 || !view.pages.includes('report')) return null;
  return (
    <Stack row gap="l">
      <Muted>くわしい数字</Muted>
      {found.map((name) => (
        <Link key={name} href={`${file}${hrefOf(name)}`}>
          {titleOfSection(name)}
        </Link>
      ))}
    </Stack>
  );
}

function Slide({ theme }: { theme: Theme }) {
  const { screen, view } = useApp();
  const { group, moved, others } = theme;
  const [main, ...rest] = moved;
  const plugins = [
    ...moved.map(({ metric }) => metric.plugin),
    ...others.map(({ plugin }) => plugin),
  ];
  const pulls =
    main === undefined || screen.rows === null
      ? []
      : main.metric.pulls(screen.rows, spans(screen.now, view.hours).last);
  const tone = main?.finding?.tone;
  return (
    <Card
      title={main === undefined ? `${group}で変わったこと` : headline(main, screen.branch)}
      level={2}
      actions={<Badge>{group}</Badge>}
    >
      <Stack gap="xl">
        {main === undefined ? null : (
          <>
            <Stat
              label={titleOf(main.metric, screen.branch)}
              value={`${show(main.last.value ?? 0)}${main.metric.unit}`}
              size="l"
              before={`${show(main.prev.value ?? 0)}${main.metric.unit}`}
              change={tone === undefined ? '変わった' : TONES[tone].text}
              trend={(main.last.value ?? 0) > (main.prev.value ?? 0) ? 'up' : 'down'}
              tone={tone === 'bad' ? 'danger' : tone === 'good' ? 'success' : 'neutral'}
              hint={`${main.metric.how}。直近 ${show(main.last.count)}${main.metric.counter}、その前 ${show(main.prev.count)}${main.metric.counter}`}
            />
            <HalfBars metric={main.metric} />
          </>
        )}
        {rest.length === 0 ? null : <Lines label={`${group}の、ほかに動いた数字`} items={rest} />}
        {others.length === 0 ? null : (
          <List
            label="ほかの気づき"
            items={others.map((finding, i) => ({ id: String(i), finding }))}
          >
            {({ finding }) => (
              <span>
                <ToneBadge tone={finding.tone} /> {finding.text}
              </span>
            )}
          </List>
        )}
        {main === undefined || pulls.length === 0 ? null : (
          <div>
            <strong>{main.metric.pullsTitle}</strong>
            <PullList items={pulls} />
          </div>
        )}
        <More plugins={plugins} />
      </Stack>
    </Card>
  );
}

/** まとめのページの「めくる」。先に全部を比べ、動いたリポジトリごとに 1 枚を付ける */
export function RepoDigest() {
  const app = useApp();
  const { screen, view, links } = app;
  const nameOf = useRepoName();
  const all = screen.members.map((member) => {
    const { list, bad, good } = themesOf(member, view);
    const theme: Theme = {
      group: nameOf(member.repo),
      moved: list.flatMap(({ moved }) => moved),
      others: list.flatMap(({ others }) => others),
    };
    return { member, theme, bad, good };
  });
  const moved = all
    .filter(({ theme }) => theme.moved.length + theme.others.length > 0)
    .toSorted((a, b) => b.bad - a.bad || b.good - a.good);
  const quiet = all.filter((one) => !moved.includes(one)).map(({ theme }) => theme.group);
  const count = (of: 'bad' | 'good'): number => all.reduce((sum, one) => sum + one[of], 0);
  const span = spanName(view.hours);
  const within = (member: Screen & { repo: string }, children: ComponentChildren) => (
    <AppContext.Provider
      // oxlint-disable-next-line react/jsx-no-constructed-context-values -- 1 枚ごとに、違うリポジトリの値を渡す
      value={{
        ...app,
        screen: { ...member, rows: screen.rows === null ? null : rowsIn(screen.rows, member.repo) },
      }}
    >
      {children}
    </AppContext.Provider>
  );
  const slides = [
    <Card
      key="top"
      title={
        moved.length === 0
          ? `直近${span}、大きく変わった数字は無い`
          : `直近${span}で、悪くなった数字が${count('bad')}つ、良くなった数字が${count('good')}つ`
      }
      level={2}
    >
      <Stack gap="xl">
        {moved.map(({ member, theme }) => (
          <div key={member.repo}>
            <div>
              <Link href={links.repos.find(({ name }) => name === member.repo)?.href ?? ''}>
                {theme.group}
              </Link>
            </div>
            {theme.moved.length === 0
              ? null
              : within(member, <Lines label={theme.group} items={theme.moved} />)}
            {theme.others.length === 0 ? null : (
              <Muted>ほかに気づきが {theme.others.length} つ</Muted>
            )}
          </div>
        ))}
        {quiet.length === 0 ? null : (
          <Muted>{quiet.join('、')} には、大きく変わった数字が無いか、比べるだけの数が無い。</Muted>
        )}
        {moved.length === 0 ? null : (
          <Muted>横にめくると、リポジトリごとに 1 枚ずつ見られる。</Muted>
        )}
      </Stack>
    </Card>,
    ...moved.map(({ member, theme }) => (
      <div key={member.repo}>{within(member, <Slide theme={theme} />)}</div>
    )),
  ];
  return <Carousel key={`${view.hours} ${view.role}`} label="変わったこと" slides={slides} />;
}

export function Digest() {
  const { screen, view } = useApp();
  const { list, still, bad, good } = themesOf(screen, view);
  const span = spanName(view.hours);
  const title =
    bad + good === 0 && list.length === 0
      ? `直近${span}、大きく変わった数字は無い`
      : `直近${span}で、悪くなった数字が${bad}つ、良くなった数字が${good}つ`;
  const slides = [
    <Card key="top" title={title} level={2}>
      <Stack gap="xl">
        {list.map(({ group, moved, others }) => (
          <div key={group}>
            <strong>{group}</strong>
            {moved.length === 0 ? null : <Lines label={group} items={moved} />}
            {others.length === 0 ? null : <Muted>ほかに気づきが {others.length} つ</Muted>}
          </div>
        ))}
        {still.length === 0 ? null : (
          <div>
            <strong>大きくは変わらなかった</strong>
            <Lines label="大きくは変わらなかった数字" items={still} />
          </div>
        )}
        {screen.notes === 0 || !view.pages.includes('report') ? null : (
          <Link href="#report">読むときの注意が {screen.notes} つある</Link>
        )}
        {list.length === 0 ? null : <Muted>横にめくると、分類ごとに 1 枚ずつ見られる。</Muted>}
      </Stack>
    </Card>,
    ...list.map((theme) => <Slide key={theme.group} theme={theme} />),
  ];
  return <Carousel key={`${view.hours} ${view.role}`} label="変わったこと" slides={slides} />;
}
