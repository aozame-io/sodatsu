/** パネル 1 つの設定。変えたものは、すぐボードに出る。 */
import { TrashIcon } from '@najimu/icons/preact';
import {
  Button,
  Drawer,
  FormField,
  Muted,
  NumberField,
  SegmentedControl,
  Select,
  Stack,
  TextArea,
  TextField,
} from '@najimu/ui/preact';

import { TEXT_LIMIT } from '../view/asked.ts';
import type { PanelChange } from '../view/boards.ts';
import { metricOf } from '../view/metrics.ts';
import { spanName } from '../view/term.ts';
import { type PanelId, type PanelPlace, TITLE_LIMIT } from '../view/view.ts';
import { shortName, useApp } from './context.ts';
import { PanelLook } from './panelLook.tsx';
import { metricFor, pluginOf, reposOf, titleOf } from './panelNames.tsx';
import { QueryEditor } from './queryEditor.tsx';
import { useNarrow } from './useNarrow.ts';

const WIDTHS = [
  { id: '1', title: '4分の1' },
  { id: '2', title: '半分' },
  { id: '3', title: '4分の3' },
  { id: '4', title: '全部' },
] as const;

type Props = {
  panel: PanelPlace;
  onChange: (change: PanelChange) => void;
  onRemove: () => void;
  onClose: () => void;
};
export function PanelSettings({ panel, onChange, onRemove, onClose }: Props) {
  const { screen, links, view, term, saveView } = useApp();
  const isNarrow = useNarrow();
  const { id, title, hours, repo, width } = panel;
  const own = titleOf(id, screen.branch);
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
    <Drawer
      open
      side={isNarrow ? 'bottom' : 'end'}
      title="パネルの設定"
      description={own}
      closeLabel="閉じる"
      onClose={onClose}
    >
      <Stack gap="l">
        <FormField label="題名" hint="空にすると、元の名前に戻る" limit={TITLE_LIMIT}>
          {(control) => (
            <TextField
              {...control}
              value={title ?? ''}
              placeholder={own}
              onInput={(event) => {
                const text = event.currentTarget.value;
                if (text.length <= TITLE_LIMIT) {
                  // 自分で作ったグラフには、元の名前が無い
                  if (text.trim() !== '') onChange({ title: text });
                  else if (panel.query === undefined) onChange({ title: undefined });
                }
              }}
            />
          )}
        </FormField>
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
                  // 数字 1 つの幅では、グラフも比べる棒も狭い
                  ...(next !== metricId && (width ?? 1) < 2 ? { width: 2 } : {}),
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
          <FormField
            label="期間"
            hint="決めておくと、ページの期間を変えても、このパネルは変わらない"
          >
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
        <Stack gap="s">
          <Muted>横幅（広い画面のとき）</Muted>
          <SegmentedControl
            label="横幅"
            items={WIDTHS}
            value={String(width ?? 1)}
            onChange={(next) => onChange({ width: Number(next) })}
          />
        </Stack>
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
        <Stack row>
          <Button tone="danger" onClick={onRemove}>
            <TrashIcon /> ボードから外す
          </Button>
        </Stack>
      </Stack>
    </Drawer>
  );
}
