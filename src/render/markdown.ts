import type { Cell, Finding, Panel } from '../plugin.ts';
/** 同じ数字の文章。CI の Summary やチャットに貼る。 */
import type { Page, Report } from '../report.ts';
import { stamp } from '../time.ts';
import { amountText } from '../units.ts';
import { byRepo, markOf } from './changes.ts';
import { readingOf, titleOf } from './html.ts';

const cell = (value: Cell, unit = ''): string => {
  if (value === null) return '—';
  const text = typeof value === 'number' ? amountText(value, unit) : `${value}${unit}`;
  return text.replaceAll('|', String.raw`\|`).replaceAll('\n', ' ');
};
const row = (cells: readonly string[]): string => `| ${cells.join(' | ')} |`;

function panel(p: Panel): string[] {
  switch (p.type) {
    case 'stat': {
      const prev = p.compare === undefined ? '' : `（その前は ${cell(p.compare.prev, p.unit)}）`;
      const hint = p.hint === undefined ? '' : `。${p.hint}`;
      return [`- ${p.label}: ${cell(p.value, p.value === null ? '' : p.unit)}${prev}${hint}`];
    }
    case 'table': {
      return [
        '',
        `**${p.title}**`,
        '',
        row(p.head.map((text) => cell(text))),
        row(p.head.map((_, i) => (i === 0 ? '---' : '---:'))),
        ...p.rows.map((cells) => row(cells.map((value) => cell(value)))),
        '',
      ];
    }
    case 'text': {
      return ['', p.text, ''];
    }
    // 並びの長いグラフは文章に向かない。値は summary.json にある
    case 'line':
    case 'bars':
    case 'stacked':
    case 'html': {
      break;
    }
  }
  return [];
}

const bullets = (findings: readonly Finding[]): string[] =>
  findings.map((finding) => `- ${markOf(finding)}: ${finding.text}`);

function findingsOf(page: Page, all: readonly Page[]): string[] {
  if (page.findings.length === 0) return [page.lack || '大きく変わった数字は無い。'];
  const lack = page.lack === '' ? [] : [page.lack, ''];
  if (page.repo !== null) return [...lack, ...bullets(page.findings)];
  const { groups, rest } = byRepo(page, all);
  return [
    ...lack,
    ...groups.flatMap(({ repo, findings }) => [`### ${repo}`, '', ...bullets(findings), '']),
    rest,
  ];
}

export function markdown(report: Report, page: Page): string {
  const { period } = report;
  const out = [
    `# ${titleOf(page, report.pages)}`,
    '',
    `${stamp(period.now, period.tz)} 時点。「直近」は ${period.label}。${readingOf(page)}`,
    '',
    '## 変わった所',
    '',
    ...findingsOf(page, report.pages),
    '',
    ...page.sections.flatMap(({ title, failed, panels }) => [
      `## ${title}`,
      '',
      ...(failed ? ['取れなかった。'] : panels.flatMap(panel)),
      '',
    ]),
  ];
  if (page.notes.length > 0)
    out.push('## 読むときの注意', '', ...page.notes.map((note) => `- ${note}`), '');
  return out.join('\n').replaceAll(/\n{3,}/gu, '\n\n');
}
