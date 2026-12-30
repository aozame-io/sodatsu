/** ボードの下から出す、境目、目標、設定ファイル。 */
import {
  Button,
  FormField,
  NumberField,
  SettingRow,
  Slider,
  Stack,
  TextArea,
  useToast,
} from '@najimu/ui/preact';
import { useState } from 'preact/hooks';

import { messageOf } from '../errors.ts';
import { METRICS, titleOf as nameOf } from '../view/metrics.ts';
import { readView, type View, viewText } from '../view/view.ts';
import { useApp } from './context.ts';

export function Limits() {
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

export function Goals() {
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

/** いま開いているボードの並びを、view の形で書き出す。書き換えると、そのボードに入る */
export function ConfigFile({ view, onSave }: { view: View; onSave: (view: View) => void }) {
  const { screen } = useApp();
  const toast = useToast();
  const [draft, setDraft] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const text = draft ?? viewText(view);
  const apply = (): void => {
    try {
      onSave(readView(JSON.parse(text), screen.choices));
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
        いま開いているボードの形が、そのまま入っている。sodatsu.config.ts の{' '}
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
        <Button emphasis="strong" onClick={apply} disabled={draft === null}>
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
