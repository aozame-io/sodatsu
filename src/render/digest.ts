import type { Finding } from '../plugin.ts';
/** 変わった所だけの、短い知らせの文面。送ることはしない。どこへどう送るかは、使う側が決める。 */
import type { Page, Report } from '../report.ts';
import { stamp } from '../time.ts';
import { markOf } from './changes.ts';
import { titleOf } from './html.ts';

export type Digest = {
  /** レポートを置いた場所。書くと、文面の最後に付く */
  url?: string;
  /** 載せる数の上限。省くと 8 */
  most?: number;
};

/** 先に読んでほしい順。数が足りないものは載せない */
const ORDER: readonly Finding['tone'][] = ['bad', 'neutral', 'good'];

/** 書式の記号を使わない。Slack でもメールでも、そのまま読める */
export function digest(report: Report, page: Page): string {
  const { period, failures } = report;
  const { url, most = 8 } = report.digest;
  const found = ORDER.flatMap((tone) => page.findings.filter((finding) => finding.tone === tone));
  const rest = found.length - most;
  const failed = new Set(failures.map(({ plugin }) => plugin)).size;
  const lines = [
    titleOf(page, report.pages),
    `${stamp(period.now, period.tz)} 時点。「直近」は ${period.label}。`,
    '',
    ...(page.lack === '' ? [] : [page.lack]),
    ...(found.length === 0 && page.lack === '' ? ['大きく変わった数字は無い。'] : []),
    ...found
      .slice(0, most)
      .map(
        (finding) =>
          `・${finding.repo === undefined ? '' : `${finding.repo} `}${markOf(finding)}: ${finding.text.replaceAll(/\s+/gu, ' ')}`,
      ),
    ...(rest > 0 ? [`ほかに ${rest} 件ある。`] : []),
    ...(failed > 0 ? [`取れなかった指標が ${failed} 個ある。`] : []),
    ...(url === undefined ? [] : ['', url]),
  ];
  return `${lines.join('\n')}\n`;
}
