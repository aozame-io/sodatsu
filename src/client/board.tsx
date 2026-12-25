/** 組む: 見る人がパネルを選んで並べる。画面で変えた形は、そのまま設定ファイルになる。 */
import {
  ChartBarIcon,
  CompareIcon,
  EllipsisIcon,
  HashIcon,
  ListIcon,
  PlusIcon,
  ResetIcon,
  SettingsIcon,
  SlidersIcon,
} from '@soroe/icons/preact';
import {
  Button,
  CommandPalette,
  Dashboard,
  Drawer,
  Empty,
  FormField,
  Link,
  List,
  Menu,
  MenuItem,
  MenuSeparator,
  Meter,
  Muted,
  Notice,
  NumberField,
  SettingRow,
  Slider,
  Stack,
  Stat,
  TextArea,
  useToast,
} from '@soroe/ui/preact';
import type { VNode } from 'preact';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';

import { messageOf } from '../errors.ts';
import { ENOUGH } from '../findings.ts';
import { GROUPS } from '../plugin.ts';
import {
  compare,
  compareAll,
  metricOf,
  type MetricId,
  METRICS,
  show,
  spanName,
  spans,
  titleOf as nameOf,
} from '../view/metrics.ts';
import {
  type PanelId,
  type PanelPlace,
  panelsOf,
  readView,
  type View,
  viewText,
} from '../view/view.ts';
import { HalfBars, PullList, ToneBadge, useApp, useRepoName } from './parts.tsx';
import { copyOf, groupOfSection, leadOfSection, SectionIcon, titleOfSection } from './whole.tsx';

const SUMMARY = 'まとめ';
const isMetric = (id: string): id is MetricId => METRICS.some((m) => m.id === id);
const chartOf = (id: PanelId): MetricId | null => {
  const name = id.split(':')[0] ?? '';
  return id.endsWith(':chart') && isMetric(name) ? name : null;
};
const reposOf = (id: PanelId): MetricId | null => {
  const name = id.split(':')[0] ?? '';
  return id.endsWith(':repos') && isMetric(name) ? name : null;
};
const pluginOf = (id: PanelId): string | null => (id.startsWith('report:') ? id.slice(7) : null);
const TITLES: Readonly<Record<string, string>> = {
  changes: '変わった所',
  falls: '直近で落ちた PR',
  viewpoints: '種類ごとの、一発で通った割合',
};
function titleOf(id: PanelId, branch: string): string {
  const chart = chartOf(id);
  if (chart !== null) return `${nameOf(metricOf(chart), branch)}の動き`;
  const repos = reposOf(id);
  if (repos !== null) return `${nameOf(metricOf(repos), branch)}をリポジトリで比べる`;
  if (isMetric(id)) return nameOf(metricOf(id), branch);
  const plugin = pluginOf(id);
  if (plugin !== null) return titleOfSection(plugin);
  return TITLES[id] ?? id;
}

const ORDER: readonly string[] = [SUMMARY, ...GROUPS];
/** 分類の並ぶ順。自分で付けた分類は、付いてくるものの後ろ */
const placeOf = (group: string): number =>
  ORDER.includes(group) ? ORDER.indexOf(group) : ORDER.length;
/** 一覧での分類とアイコンと、探すための言葉 */
function aboutOf(id: PanelId): {
  group: string;
  icon: VNode;
  description: string;
  keywords: string;
} {
  const plugin = pluginOf(id);
  if (plugin !== null)
    return {
      group: groupOfSection(plugin),
      icon: <SectionIcon plugin={plugin} />,
      description: '表とグラフ',
      keywords: `${plugin} ${leadOfSection(plugin) ?? ''}`,
    };
  const chart = chartOf(id);
  const repos = reposOf(id);
  const metric = metricOf(chart ?? repos ?? (isMetric(id) ? id : 'firstPass'));
  if (repos !== null)
    return {
      group: metric.group,
      icon: <CompareIcon />,
      description: 'リポジトリごとの棒',
      keywords: `${id} ${metric.how}`,
    };
  if (chart !== null || isMetric(id))
    return {
      group: metric.group,
      icon: chart === null ? <HashIcon /> : <ChartBarIcon />,
      description: chart === null ? '数字 1 つ' : '棒グラフ',
      keywords: `${id} ${metric.how}`,
    };
  return {
    group: id === 'changes' ? SUMMARY : metric.group,
    icon: <ListIcon />,
    description: '一覧',
    keywords: id,
  };
}

function MetricPanel({ id }: { id: MetricId }) {
  const { screen, view } = useApp();
  const { metric, last, prev, finding } = compare(screen, metricOf(id), view.hours, view.limits);
  const goal = view.goals[id];
  const tone =
    finding?.tone === 'bad' ? 'danger' : finding?.tone === 'good' ? 'success' : 'neutral';
  const same = last.value === prev.value;
  const met =
    goal === undefined || last.value === null
      ? null
      : metric.better === 'down'
        ? last.value <= goal
        : last.value >= goal;
  return (
    <Stat
      label={nameOf(metric, screen.branch)}
      value={last.value === null ? '—' : `${show(last.value)}${metric.unit}`}
      change={
        prev.value === null ? 'その前は数字が無い' : `その前は ${show(prev.value)}${metric.unit}`
      }
      {...(same || last.value === null || prev.value === null
        ? {}
        : { trend: last.value > prev.value ? 'up' : 'down' })}
      tone={tone}
      hint={
        met === null || goal === undefined
          ? `直近${spanName(view.hours)}の ${show(last.count)}${metric.counter}`
          : `目標 ${show(goal)}${metric.unit}${met ? 'に届いている' : metric.better === 'down' ? 'を越えている' : 'に届いていない'}`
      }
    />
  );
}

/** 同じ数字を、リポジトリごとに並べる。全体は、元の PR と CI を合わせて数え直したもの */
function Repos({ id }: { id: MetricId }) {
  const { screen, view, links } = useApp();
  const short = useRepoName();
  const metric = metricOf(id);
  const rows = [
    ...screen.members.map((member) => ({
      name: short(member.repo),
      href: links.repos.find(({ name }) => name === member.repo)?.href,
      ...compare(member, metric, view.hours, view.limits),
    })),
    { name: '全体', href: undefined, ...compare(screen, metric, view.hours, view.limits) },
  ];
  // 本数の全体は足した数なので、ほかと同じ物差しに乗せると、棒がみんな短くなる
  const total = id === 'merged';
  const shown = total ? rows.slice(0, -1) : rows;
  const max =
    metric.kind === 'percent' ? 100 : Math.max(1, ...shown.map(({ last }) => last.value ?? 0));
  const put = (value: number | null): string =>
    value === null ? '—' : `${show(value)}${metric.unit}`;
  // 字の幅が違うと棒の長さもずれて比べられないので、いちばん長い字にそろえる
  const wide = Math.max(
    ...shown.map(({ last }) =>
      // oxlint-disable-next-line typescript/no-misused-spread -- 数字と単位だけの短い字なので、組み合わせる絵文字などは無い
      [...put(last.value)].reduce((sum, c) => sum + (c > 'ÿ' ? 1 : 0.65), 0),
    ),
  );
  return (
    <div class="versus" style={{ '--versus-text': `${wide}em` }}>
      {rows.map(({ name, href, last, prev, finding }) => (
        <div key={name}>
          <div class="item">
            {href === undefined ? <strong>{name}</strong> : <Link href={href}>{name}</Link>}
            <Stack row gap="s">
              {finding === null || finding.tone === 'thin' ? null : (
                <ToneBadge tone={finding.tone} />
              )}
              {total && href === undefined ? <span class="digits">{put(last.value)}</span> : null}
              <Muted>その前は {put(prev.value)}</Muted>
            </Stack>
          </div>
          {total && href === undefined ? null : (
            <Meter label={name} value={last.value ?? 0} max={max} text={put(last.value)} />
          )}
          {id === 'merged' || last.count === 0 || last.count >= ENOUGH ? null : (
            <Muted>
              数えたのは {last.count}
              {metric.counter}だけ
            </Muted>
          )}
        </div>
      ))}
    </div>
  );
}

function Changes() {
  const { screen, view } = useApp();
  const short = useRepoName();
  const moved = (screen.repo === null ? screen.members : [screen]).flatMap((from) =>
    compareAll(from, view.hours, view.limits)
      .filter(({ finding }) => finding !== null && finding.tone !== 'thin')
      .map((item) => ({
        ...item,
        id: `${from.repo} ${item.metric.id}`,
        repo: short(from.repo ?? ''),
        branch: from.branch,
      })),
  );
  if (moved.length === 0) return <Muted>大きく変わった数字は無い</Muted>;
  return (
    <List label="変わった所" items={moved}>
      {({ metric, finding, last, prev, repo, branch }) => (
        <div class="item">
          <span>
            {repo === '' ? null : <Muted>{repo}</Muted>} {nameOf(metric, branch)}
          </span>
          <Stack row gap="m">
            <span class="digits">
              {show(prev.value ?? 0)} → {show(last.value ?? 0)}
              {metric.unit}
            </span>
            {finding === null ? null : <ToneBadge tone={finding.tone} />}
          </Stack>
        </div>
      )}
    </List>
  );
}

function Viewpoints() {
  const groups = useApp().screen.viewpoints.filter(({ count }) => count >= ENOUGH);
  return (
    <Stack gap="s">
      {groups.map(({ name, value }) => (
        <div key={name}>
          <span>{name}</span>
          <Meter label={name} value={value ?? 0} max={100} text={`${show(value ?? 0)}%`} />
        </div>
      ))}
      <Muted>全期間。{ENOUGH}本以上ある種類だけ</Muted>
    </Stack>
  );
}

/** レポートの節を、そのまま写す。期間や境目を変えても、この中の数字は変わらない */
function Section({ plugin }: { plugin: string }) {
  const { screen } = useApp();
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => box.current?.replaceChildren(...copyOf(plugin)), [plugin]);
  return (
    <Stack gap="s">
      <div ref={box} />
      <Muted>直近は{spanName(screen.choices.hours)}。上で選んだ長さは効かない</Muted>
    </Stack>
  );
}

function Panel({ id }: { id: PanelId }) {
  const { screen, view } = useApp();
  const { rows, now } = screen;
  const chart = chartOf(id);
  if (chart !== null) return <HalfBars metric={metricOf(chart)} />;
  const repos = reposOf(id);
  if (repos !== null) return <Repos id={repos} />;
  if (isMetric(id)) return <MetricPanel id={id} />;
  if (id === 'changes') return <Changes />;
  if (id === 'viewpoints') return <Viewpoints />;
  const plugin = pluginOf(id);
  if (plugin !== null) return <Section plugin={plugin} />;
  if (rows === null) return null;
  return <PullList items={metricOf('firstPass').pulls(rows, spans(now, view.hours).last)} />;
}

function Limits() {
  const { view, saveView } = useApp();
  const set = (part: Partial<View['limits']>): void =>
    saveView({ ...view, limits: { ...view.limits, ...part } });
  const { points, ratio, count } = view.limits;
  return (
    <div>
      <SettingRow below title="割合は、何ポイント動いたら「変わった」にする？">
        {(control) => (
          <Slider
            {...control}
            min={2}
            max={30}
            value={points}
            onChange={(v) => set({ points: v })}
            format={(v) => `${v}ポイント`}
          />
        )}
      </SettingRow>
      <SettingRow
        below
        title="時間や行数は、何倍から？"
        description="CI の時間だけは、この半分の変化から取り上げる"
      >
        {(control) => (
          <Slider
            {...control}
            min={1.1}
            max={3}
            step={0.1}
            value={ratio}
            onChange={(v) => set({ ratio: v })}
            format={(v) => `${v}倍`}
          />
        )}
      </SettingRow>
      <SettingRow below title="何本あれば比べる？">
        {(control) => (
          <Slider
            {...control}
            min={3}
            max={50}
            value={count}
            onChange={(v) => set({ count: v })}
            format={(v) => `${v}本`}
          />
        )}
      </SettingRow>
    </div>
  );
}

function Goals() {
  const { screen, view, saveView } = useApp();
  return (
    <div>
      {METRICS.filter((m) => m.better !== undefined).map((metric) => (
        <SettingRow
          key={metric.id}
          title={nameOf(metric, screen.branch)}
          description={`${metric.better === 'down' ? 'これ以下' : 'これ以上'}（${metric.unit}）。空なら目標なし`}
        >
          {(control) => (
            <NumberField
              {...control}
              min={0}
              value={view.goals[metric.id] ?? ''}
              decreaseLabel="減らす"
              increaseLabel="増やす"
              onInput={(e) => {
                const { [metric.id]: _, ...goals } = view.goals;
                const text = e.currentTarget.value;
                const value = Number(text);
                saveView({
                  ...view,
                  goals: text === '' || !(value >= 0) ? goals : { ...goals, [metric.id]: value },
                });
              }}
            />
          )}
        </SettingRow>
      ))}
    </div>
  );
}

function ConfigFile() {
  const { screen, view, saveView } = useApp();
  const toast = useToast();
  const [draft, setDraft] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const text = draft ?? viewText(view);
  const apply = (): void => {
    try {
      saveView(readView(JSON.parse(text), screen.choices));
      setDraft(null);
      setProblem(null);
      toast('設定のとおりにした');
    } catch (error) {
      setProblem(
        error instanceof SyntaxError
          ? 'JSON として読めない。カンマや括弧を確かめる'
          : messageOf(error),
      );
    }
  };
  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(text);
      toast('コピーした');
    } catch {
      toast('コピーできなかった。文字を長押しして選ぶ', { tone: 'warning' });
    }
  };
  return (
    <Stack gap="l">
      <p>
        画面で変えた形が、そのまま入っている。sodatsu.config.ts の{' '}
        {screen.repo === null ? 'overview' : 'view'} に貼ると、開いた人みんなの最初の形になる。
      </p>
      <FormField
        label={screen.repo === null ? 'overview' : 'view'}
        {...(problem === null ? {} : { error: problem })}
      >
        {(control) => (
          <TextArea
            {...control}
            code
            rows={16}
            spellcheck={false}
            value={text}
            onInput={(e) => setDraft(e.currentTarget.value)}
          />
        )}
      </FormField>
      <Stack row gap="m">
        <Button tone="primary" onClick={apply} disabled={draft === null}>
          書き換えた形にする
        </Button>
        <Button
          onClick={() => {
            void copy();
          }}
        >
          コピー
        </Button>
      </Stack>
    </Stack>
  );
}

export function BoardView() {
  const { screen, view, saveView } = useApp();
  const initial = screen.view;
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const change = (next: View, said: string): void => {
    const before = view;
    saveView(next);
    toast(said, { action: { label: '元に戻す', onPress: () => saveView(before) } });
  };
  const changed = viewText(view) !== viewText(initial);
  const items = view.panels.map((panel) => ({
    ...panel,
    title: titleOf(panel.id, screen.branch),
    titleHidden: isMetric(panel.id),
  }));
  const save = (list: readonly PanelPlace[]): void =>
    saveView({
      ...view,
      panels: list.map(({ id, width, height }) => ({
        id,
        ...(width === undefined ? {} : { width }),
        ...(height === undefined ? {} : { height }),
      })),
    });
  const missing = panelsOf({ ...screen.choices, plugins: screen.choices.shown })
    .filter((id) => !view.panels.some((p) => p.id === id))
    .map((id) => ({ id, title: titleOf(id, screen.branch), ...aboutOf(id) }));
  return (
    <Stack gap="l">
      <Stack row gap="m">
        <Button tone={editing ? 'primary' : 'neutral'} onClick={() => setEditing(!editing)}>
          {editing ? '並べ終わった' : '並べ替える'}
        </Button>
        <Button opens="add-panel">
          <PlusIcon /> パネルを足す
        </Button>
        <Menu label="ほかの操作" icon={<EllipsisIcon />}>
          <MenuItem title="境目と目標" icon={<SlidersIcon />} opens="limits" />
          <MenuItem title="設定ファイル" icon={<SettingsIcon />} opens="config" />
          {changed ? (
            <>
              <MenuSeparator />
              <MenuItem
                title="最初の形に戻す"
                icon={<ResetIcon />}
                onClick={() => change(initial, '最初の形に戻した')}
              />
            </>
          ) : null}
        </Menu>
      </Stack>
      {editing ? (
        <Notice>
          左上のつまみで並べ替えて、× で外す。広い画面なら、右下の角で大きさも変えられる。
        </Notice>
      ) : null}
      <Dashboard
        label="自分のボード"
        items={items}
        editing={editing}
        onChange={save}
        empty={<Empty title="パネルが無い">「パネルを足す」から選ぶ</Empty>}
      >
        {({ id }) => <Panel id={id} />}
      </Dashboard>
      {screen.repo === null ? (
        <Muted>
          「全体」は、全部のリポジトリの PR と CI を合わせて数え直したもの。PR
          の多いリポジトリに寄る。
        </Muted>
      ) : null}
      <Muted>変えた形は、この端末だけに残る。</Muted>

      <CommandPalette
        id="add-panel"
        title="パネルを足す"
        searchLabel="名前や中身で探す"
        commands={missing
          .toSorted((x, y) => placeOf(x.group) - placeOf(y.group))
          .map((panel) => ({
            ...panel,
            onRun: () =>
              change(
                {
                  ...view,
                  panels: [
                    ...view.panels,
                    {
                      id: panel.id,
                      ...(isMetric(panel.id) ? {} : { width: pluginOf(panel.id) === null ? 2 : 4 }),
                    },
                  ],
                },
                `「${panel.title}」を最後に足した`,
              ),
          }))}
        countText={(count) => (count === 0 ? '合うパネルが無い' : `${count}個`)}
      />
      <Drawer id="limits" side="bottom" title="境目と目標" closeLabel="閉じる">
        <Stack gap="xl">
          <Limits />
          <Goals />
        </Stack>
      </Drawer>
      <Drawer id="config" side="bottom" title="設定ファイル" closeLabel="閉じる">
        <ConfigFile />
      </Drawer>
    </Stack>
  );
}
