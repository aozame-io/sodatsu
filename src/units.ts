/** 数字と単位の書き方。分は、読みやすいように時間や日に直す。 */
import { round1 } from './math.ts';

const plain = (value: number): string => value.toLocaleString('ja-JP');

/** 分の長さ。7.5分、42分、4時間11分。days なら、2 日からは「2日6時間」にする */
export function lengthText(minutes: number, days = false): string {
  if (minutes < 10) return `${plain(round1(minutes) ?? 0)}分`;
  const whole = Math.round(minutes);
  if (whole < 60) return `${whole}分`;
  const hours = Math.round(minutes / 60);
  if (days && hours >= 48)
    return `${plain(Math.floor(hours / 24))}日${hours % 24 === 0 ? '' : `${hours % 24}時間`}`;
  return `${plain(Math.floor(whole / 60))}時間${whole % 60 === 0 ? '' : `${whole % 60}分`}`;
}

/**
 * レポートの数字に、単位を付ける。1 時間からの「分」と、1 時間より短い「時間」を直す。
 * 1 時間からの「時間」はそのまま。働く時間だけを数えたものが混じり、24 時間を 1 日にすると、違う長さに読める。
 */
export function amountText(value: number, unit = ''): string {
  if (unit === '分' && value >= 60) return lengthText(value);
  if (unit === '時間' && value >= 0 && value < 1) return lengthText(value * 60);
  return `${plain(value)}${unit}`;
}
