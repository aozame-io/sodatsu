/** 組む: 見る人がパネルを選んで並べる。画面で変えた形は、そのまま設定ファイルになる。 */
import {
  Button,
  Dashboard,
  Drawer,
  Empty,
  FormField,
  Notice,
  NumberField,
  SettingRow,
  Slider,
  Stack,
  Stat,
  TextArea,
  useToast,
} from '@soroe/ui/preact';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';

import { ENOUGH } from '../findings.ts';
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
import { HalfBars, PullList, ToneBadge, useApp } from './parts.tsx';
import {
  type PanelId,
  type PanelPlace,
  panelsOf,
  PRESETS,
  readView,
  type View,
  viewText,
} from '../view/view.ts';
import { copyOf, titleOfSection } from './whole.tsx';

const isMetric = (id: string): id is MetricId => METRICS.some((m) => m.id === id);
const chartOf = (id: PanelId): MetricId | null => {
  const name = id.split(':')[0] ?? '';
  return id.endsWith(':chart') && isMetric(name) ? name : null;
};
const pluginOf = (id: PanelId): string | null => (id.startsWith('report:') ? id.slice(7) : null);
function titleOf(id: PanelId, branch: string): string {
  const chart = chartOf(id);
  if (chart !== null) return `${nameOf(metricOf(chart), branch)}の動き`;
  if (isMetric(id)) return nameOf(metricOf(id), branch);
  const plugin = pluginOf(id);
  if (plugin !== null) return titleOfSection(plugin);
  return { changes: '変わった所', falls: '直近で落ちた PR', viewpoints: '種類ごとの、一発で通った割合' }[
    id as 'changes' | 'falls' | 'viewpoints'
  ];
}

function MetricPanel({ id }: { id: MetricId }) {
  const { screen, view } = useApp();
  const { metric, last, prev, finding } = compare(screen, metricOf(id), view.hours, view.limits);
  const goal = view.goals[id];
  const tone = finding?.tone === 'bad' ? 'danger' : finding?.tone === 'good' ? 'success' : 'neutral';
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
      change={prev.value === null ? 'その前は数字が無い' : `その前は ${show(prev.value)}${metric.unit}`}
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

function Changes() {
  const { screen, view } = useApp();
  const moved = compareAll(screen, view.hours, view.limits).filter(
    ({ finding }) => finding !== null && finding.tone !== 'thin',
  );
  if (moved.length === 0) return <p class="muted">大きく変わった数字は無い</p>;
  return (
    <ul class="changes">
      {moved.map(({ metric, finding, last, prev }) => (
        <li key={metric.id}>
          {finding === null ? null : <ToneBadge tone={finding.tone} />}{' '}
          {nameOf(metric, screen.branch)}{' '}
          <span class="digits">
            {show(prev.value ?? 0)} → {show(last.value ?? 0)}
            {metric.unit}
          </span>
        </li>
      ))}
    </ul>
  );
}

function Viewpoints() {
  const groups = useApp().screen.viewpoints.filter(({ count }) => count >= ENOUGH);
  return (
    <Stack gap="s">
      <div class="points">
        {groups.map(({ name, value }) => (
          <>
            <span>{name}</span>
            <i style={{ width: `${value ?? 0}%` }} />
            <span class="digits">{show(value ?? 0)}%</span>
          </>
        ))}
      </div>
      <p class="muted">全期間。{ENOUGH}本以上ある種類だけ</p>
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
      <p class="muted">直近は{spanName(screen.choices.hours)}。上で選んだ長さは効かない</p>
    </Stack>
  );
}

function Panel({ id }: { id: PanelId }) {
  const { screen, view } = useApp();
  const { rows, now } = screen;
  const chart = chartOf(id);
  if (chart !== null) return <HalfBars metric={metricOf(chart)} />;
  if (isMetric(id)) return <MetricPanel id={id} />;
  if (id === 'changes') return <Changes />;
  if (id === 'viewpoints') return <Viewpoints />;
  const plugin = pluginOf(id);
  if (plugin !== null) return <Section plugin={plugin} />;
  if (rows === null) return null;
  return <PullList items={metricOf('firstPass').pulls(rows, spans(now, view.hours).last)} />;
}

function Limits() {
  const { view, setView } = useApp();
  const set = (part: Partial<View['limits']>): void =>
    setView({ ...view, limits: { ...view.limits, ...part } });
  const { points, ratio, count } = view.limits;
  return (
    <div>
      <SettingRow below title="割合は、何ポイント動いたら「変わった」にする？">
        {(control) => (
          <Slider {...control} min={2} max={30} value={points} onChange={(v) => set({ points: v })} format={(v) => `${v}ポイント`} />
        )}
      </SettingRow>
      <SettingRow below title="時間や行数は、何倍から？" description="CI の時間だけは、この半分の変化から取り上げる">
        {(control) => (
          <Slider {...control} min={1.1} max={3} step={0.1} value={ratio} onChange={(v) => set({ ratio: v })} format={(v) => `${v}倍`} />
        )}
      </SettingRow>
      <SettingRow below title="何本あれば比べる？">
        {(control) => (
          <Slider {...control} min={3} max={50} value={count} onChange={(v) => set({ count: v })} format={(v) => `${v}本`} />
        )}
      </SettingRow>
    </div>
  );
}

function Goals() {
  const { screen, view, setView } = useApp();
  return (
    <div>
      {METRICS.filter((m) => m.better !== undefined).map((metric) => (
        <SettingRow key={metric.id} title={nameOf(metric, screen.branch)} description={`${metric.better === 'down' ? 'これ以下' : 'これ以上'}（${metric.unit}）。空なら目標なし`}>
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
                setView({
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
  const { screen, view, setView } = useApp();
  const toast = useToast();
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const text = draft ?? viewText(view);
  const apply = (): void => {
    try {
      setView(readView(JSON.parse(text), screen.choices));
      setDraft(null);
      setError(null);
      toast('設定のとおりにした');
    } catch (cause) {
      setError(cause instanceof SyntaxError ? 'JSON として読めない。カンマや括弧を確かめる' : (cause as Error).message);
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
      <p>画面で変えた形が、そのまま入っている。sodatsu.config.ts の view に貼ると、開いた人みんなの最初の形になる。</p>
      <FormField label="view" {...(error === null ? {} : { error })}>
        {(control) => (
          <TextArea {...control} code rows={16} spellcheck={false} value={text} onInput={(e) => setDraft(e.currentTarget.value)} />
        )}
      </FormField>
      <Stack row gap="m">
        <Button tone="primary" onClick={apply} disabled={draft === null}>
          書き換えた形にする
        </Button>
        <Button onClick={copy}>コピー</Button>
      </Stack>
    </Stack>
  );
}

export function BoardView() {
  const { screen, view, setView } = useApp();
  const initial = screen.view;
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const change = (next: View, said: string): void => {
    const before = view;
    setView(next);
    toast(said, { action: { label: '元に戻す', onPress: () => setView(before) } });
  };
  const changed = viewText(view) !== viewText(initial);
  const items = view.panels.map((panel) => ({
    ...panel,
    title: titleOf(panel.id, screen.branch),
    titleHidden: isMetric(panel.id),
  }));
  const save = (list: readonly PanelPlace[]): void =>
    setView({
      ...view,
      panels: list.map(({ id, width, height }) => ({
        id,
        ...(width === undefined ? {} : { width }),
        ...(height === undefined ? {} : { height }),
      })),
    });
  const missing = panelsOf(screen.choices).filter((id) => !view.panels.some((p) => p.id === id));
  return (
    <Stack gap="l">
      <Stack row gap="m">
        <Button tone={editing ? 'primary' : 'neutral'} onClick={() => setEditing(!editing)}>
          {editing ? '並べ終わった' : '並べ替える'}
        </Button>
        <Button opens="add-panel">パネルを足す</Button>
        <Button opens="limits">境目と目標</Button>
        <Button opens="config">設定ファイル</Button>
      </Stack>
      {editing ? <Notice>左上のつまみで並べ替えて、× で外す。広い画面なら、右下の角で大きさも変えられる。</Notice> : null}
      <Dashboard
        label="自分のボード"
        items={items}
        editing={editing}
        onChange={save}
        empty={<Empty title="パネルが無い">「パネルを足す」から選ぶ</Empty>}
      >
        {({ id }) => <Panel id={id} />}
      </Dashboard>
      <div class="chips">
        <span class="muted">用意した形</span>
        {PRESETS.map((preset) => (
          <Button key={preset.id} quiet onClick={() => change({ ...view, ...preset.view }, `「${preset.title}」の形にした`)}>
            {preset.title}
          </Button>
        ))}
        {changed ? (
          <Button quiet onClick={() => change(initial, '最初の形に戻した')}>
            最初の形に戻す
          </Button>
        ) : null}
      </div>
      <p class="muted">変えた形は、この端末だけに残る。用意した形の目標の数字は、例として入れたもの。</p>

      <Drawer id="add-panel" side="bottom" title="パネルを足す" closeLabel="閉じる">
        <div>
          {missing.length === 0 ? <p>全部のパネルが出ている</p> : null}
          {missing.map((id) => (
            <SettingRow key={id} title={titleOf(id, screen.branch)}>
              <Button
                aria-label={`${titleOf(id, screen.branch)}を足す`}
                onClick={() => save([...view.panels, { id, ...(isMetric(id) ? {} : { width: pluginOf(id) === null ? 2 : 4 }) }])}
              >
                足す
              </Button>
            </SettingRow>
          ))}
        </div>
      </Drawer>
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
