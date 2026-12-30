/** Najimu の部品の言葉。ボードに置くものは、この画面ではどこでも「パネル」と呼ぶ。 */
import { chartsJa } from '@najimu/charts/preact';
import { dashboardJa } from '@najimu/dashboard/preact';
import { ja } from '@najimu/ui/preact';

export const WORDS = [
  ja,
  chartsJa,
  {
    ...dashboardJa,
    widgetList: 'パネルの一覧',
    widgetSettings: 'パネルの設定',
    findWidget: '名前や中身で探す',
    noSuchWidget: '合うパネルが無い',
    removeWidget: 'ボードから外す',
  },
];
