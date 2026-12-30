/** 見せ方を選び、見た目を決める欄。選んだ種類で効くものだけを出す。変えると、すぐパネルに出る。 */
import { Choice, Choices, Muted, Stack, Switch } from '@najimu/ui/preact';

import { type LookId, lookOf, LOOKS, seenOf } from '../bi/look.ts';
import { isTime } from '../bi/shape.ts';
import { AVERAGE_LIMIT, type LookStyle } from '../bi/style.ts';
import { Levels } from './levelFields.tsx';
import { Amount, Pick } from './lookFields.tsx';
import type { LookProps } from './lookParts.ts';

type Change = (change: { [K in keyof LookStyle]?: LookStyle[K] | undefined }) => void;

type Props = Pick<LookProps, 'answer' | 'query' | 'source'> & {
  style: LookStyle;
  look: LookId;
  onLook: (look: LookId) => void;
  onStyle: (style: LookStyle) => void;
};
export function LookSettings({ look, answer, query, source, style, onLook, onStyle }: Props) {
  const kind = lookOf(look);
  const seen = seenOf(answer, query, source !== undefined, style);
  const unit = answer.unit === '' ? '' : `（${answer.unit}）`;
  const change: Change = (next) => {
    const all = Object.entries({ ...style, ...next }).filter(([, value]) => value !== undefined);
    onStyle(Object.fromEntries(all));
  };
  const has = (key: keyof LookStyle): boolean => kind.uses.includes(key);
  const mine = answer.series.filter(({ before }) => before !== true).length;
  // 棒に重ねる線は、時間で分けたときだけ意味がある。積み上げには、合計の線を引く
  const canLine =
    look === 'bar' || look === 'stacked'
      ? isTime(answer) && (look === 'stacked' || mine === 1)
      : mine === 1;
  const columns = source?.table.columns ?? [];
  const numeric = columns
    .filter(({ type }) => type === 'number')
    .map(({ id, title }) => ({ id, title }));
  return (
    <Stack gap="l">
      <Pick
        label="見せ方"
        hint={kind.whyNot?.(seen) ?? kind.about}
        value={look}
        options={LOOKS.map((one) => ({
          id: one.id,
          title:
            (one.whyNot?.(seen) ?? null) === null ? one.title : `${one.title}（いまは合わない）`,
        }))}
        onChange={(id) => {
          const found = LOOKS.find((one) => one.id === id);
          if (found !== undefined) onLook(found.id);
        }}
      />
      {has('x') ? (
        <Pick
          label={look === 'scatter' ? '横の数字' : '数字の列'}
          value={style.x}
          options={[{ id: '', title: '自動' }, ...numeric]}
          onChange={(id) => change({ x: id === '' ? undefined : id })}
        />
      ) : null}
      {has('y') ? (
        <Pick
          label="縦の数字"
          value={style.y}
          options={[{ id: '', title: '自動' }, ...numeric]}
          onChange={(id) => change({ y: id === '' ? undefined : id })}
        />
      ) : null}
      {has('columns') ? (
        <Stack gap="s">
          <Muted>出す列</Muted>
          <Choices role="group" label="出す列">
            {columns
              .filter(({ id }) => id !== source?.table.link)
              .map(({ id, title }) => {
                const shown = style.columns ?? columns.map((column) => column.id);
                return (
                  <Choice
                    key={id}
                    type="checkbox"
                    checked={shown.includes(id)}
                    onChange={(checked) => {
                      const next = columns
                        .map((column) => column.id)
                        .filter((one) => (one === id ? checked : shown.includes(one)));
                      // 全部を外すと何も出ないので、最後の 1 つは残す
                      if (next.some((one) => one !== source?.table.link))
                        change({ columns: next.length === columns.length ? undefined : next });
                    }}
                  >
                    {title}
                  </Choice>
                );
              })}
          </Choices>
        </Stack>
      ) : null}
      {has('goal') ? (
        <Amount label={`目標${unit}`} value={style.goal} onChange={(goal) => change({ goal })} />
      ) : null}
      {has('better') ? (
        <Pick
          label="増えたとき"
          value={style.better}
          options={[
            { id: '', title: '良いとも悪いとも言わない' },
            { id: 'up', title: '良い' },
            { id: 'down', title: '悪い' },
          ]}
          onChange={(id) => change({ better: id === 'up' || id === 'down' ? id : undefined })}
        />
      ) : null}
      {has('levels') ? (
        <Levels levels={style.levels ?? []} onChange={(levels) => change({ levels })} />
      ) : null}
      {has('trend') && canLine ? (
        <Switch
          checked={style.trend === true}
          onChange={(trend) => change({ trend: trend ? true : undefined })}
        >
          傾きの線を重ねる
        </Switch>
      ) : null}
      {has('average') && canLine ? (
        <Amount
          label="ならす（前の何個かとの平均）"
          hint="グラフの点がこの数より少ないと、線は出ない"
          value={style.average}
          least={2}
          most={AVERAGE_LIMIT}
          whole
          onChange={(average) => change({ average })}
        />
      ) : null}
      {has('log') ? (
        <Switch
          checked={style.log === true}
          onChange={(log) => change({ log: log ? true : undefined })}
        >
          目盛りを 1、10、100 と進める（差が大きいとき）
        </Switch>
      ) : null}
      {has('min') ? (
        <Amount
          label={`いちばん小さい数字${unit}`}
          value={style.min}
          onChange={(min) => change({ min })}
        />
      ) : null}
      {has('max') ? (
        <Amount
          label={`いちばん大きい数字${unit}`}
          value={style.max}
          onChange={(max) => change({ max })}
        />
      ) : null}
      {has('height') ? (
        <Pick
          label="グラフの高さ"
          value={style.height}
          options={[
            { id: '', title: 'ふつう' },
            { id: 'low', title: '低い' },
            { id: 'high', title: '高い' },
          ]}
          onChange={(id) => change({ height: id === 'low' || id === 'high' ? id : undefined })}
        />
      ) : null}
      {has('digits') && answer.unit !== '分' ? (
        <Amount
          label="小数のけた"
          hint="省くと 1 けたまで"
          value={style.digits}
          least={0}
          most={4}
          whole
          onChange={(digits) => change({ digits })}
        />
      ) : null}
    </Stack>
  );
}
