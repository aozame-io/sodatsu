/** パネル 1 つの設定のうち、題名、場所、大きさのほか。変えたものは、すぐボードに出る。 */
import {
  FormField,
  Muted,
  NumberField,
  SegmentedControl,
  Select,
  Stack,
  TextArea,
} from '@najimu/ui/preact';

import { TEXT_LIMIT } from '../view/asked.ts';
import type { PanelChange } from '../view/boards.ts';
import { metricOf } from '../view/metrics.ts';
import { metricFor, pluginOf, reposOf } from '../view/panelIds.ts';
import { spanName } from '../view/term.ts';
import type { PanelId, PanelPlace } from '../view/view.ts';
import { shortName, useApp } from './context.ts';
import { PanelLook } from './panelLook.tsx';
import { QueryEditor } from './queryEditor.tsx';

type Props = {
  panel: PanelPlace;
  onChange: (change: PanelChange) => void;
};
export function PanelSettings({ panel, onChange }: Props) {
  const { screen, links, view, term, saveView } = useApp();
  const { id, hours, repo } = panel;
  const metricId = metricFor(id);
  const metric = metricId === null ? null : metricOf(metricId);
  const looks: { id: PanelId; title: string }[] =
    metricId === null
      ? []
      : [
          { id: metricId, title: '数字' },
          { id: `${metricId}:chart`, title: '動き' },
          ...(screen.repo === null
            ? [{ id: `${metricId}:repos` as const, title: 'リポジトリで比べる' }]
            : []),
        ];
  // 節の写しと、比べるパネルは、1 つのリポジトリに絞れない
  const isText = panel.text !== undefined;
  const canPick = !isText && screen.repo === null && reposOf(id) === null && pluginOf(id) === null;
  return (
    <Stack gap="l">
      {looks.length === 0 ? null : (
        <Stack gap="s">
          <Muted>見せ方</Muted>
          <SegmentedControl
            label="見せ方"
            items={looks}
            value={id}
            onChange={(next) =>
              onChange({
                id: next,
                ...(reposOf(next) === null ? {} : { repo: undefined }),
              })
            }
          />
        </Stack>
      )}
      {panel.query === undefined ? null : (
        <PanelLook panel={panel} query={panel.query} onChange={onChange} />
      )}
      {panel.text === undefined ? null : (
        <FormField
          label="文章"
          hint="# で見出し、- で箇条書き、**太字**、`コード`、[文字](URL) が書ける"
          limit={TEXT_LIMIT}
        >
          {(control) => (
            <TextArea
              {...control}
              rows={10}
              value={panel.text}
              onInput={(event) => {
                const text = event.currentTarget.value;
                if (text.length <= TEXT_LIMIT) onChange({ text });
              }}
            />
          )}
        </FormField>
      )}
      {panel.query === undefined ? null : (
        <QueryEditor
          tables={screen.tables}
          query={panel.query}
          tz={screen.tz}
          onChange={(query) => onChange({ query })}
        />
      )}
      {canPick ? (
        <FormField label="リポジトリ">
          {(control) => (
            <Select
              {...control}
              value={repo ?? ''}
              onChange={(event) => onChange({ repo: event.currentTarget.value || undefined })}
            >
              <option value="">全部</option>
              {screen.members.map((member) => (
                <option key={member.repo} value={member.repo}>
                  {shortName(member.repo, links.repos)}
                </option>
              ))}
            </Select>
          )}
        </FormField>
      ) : null}
      {id === 'viewpoints' || isText ? null : (
        <FormField label="期間" hint="決めておくと、ページの期間を変えても、このパネルは変わらない">
          {(control) => (
            <Select
              {...control}
              value={hours === undefined ? '' : String(hours)}
              onChange={(event) => {
                const { value } = event.currentTarget;
                onChange({ hours: value === '' ? undefined : Number(value) });
              }}
            >
              <option value="">ページと同じ（{term.name}）</option>
              {screen.choices.windows.map((one) => (
                <option key={one} value={String(one)}>
                  いつも直近{spanName(one)}
                </option>
              ))}
            </Select>
          )}
        </FormField>
      )}
      {metric === null || metric.better === undefined || metricId === null ? null : (
        <FormField
          label={`目標（${metric.unit}）`}
          hint={`${metric.better === 'down' ? 'これ以下' : 'これ以上'}を目指す。どのボードの同じ数字にも効く`}
        >
          {(control) => (
            <NumberField
              {...control}
              min={0}
              value={view.goals[metricId] ?? ''}
              decreaseLabel="減らす"
              increaseLabel="増やす"
              onInput={(event) => {
                const { [metricId]: _, ...goals } = view.goals;
                const text = event.currentTarget.value;
                const value = Number(text);
                saveView({
                  ...view,
                  goals: text === '' || !(value >= 0) ? goals : { ...goals, [metricId]: value },
                });
              }}
            />
          )}
        </FormField>
      )}
    </Stack>
  );
}
