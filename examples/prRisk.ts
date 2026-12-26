/**
 * PR に付いているリスクの点（0〜1）から、次に見る PR を並べる。点が当たっているかを、実際の CI の結果でも確かめる。試作。
 *
 * 点は作らない。PR のコメントに書いてある点を `read` で読む。点の付け方はチームごとに違うので、読み方は使う人が渡す。
 */
import { definePlugin, median, type Plugin, sum } from '../src/index.ts';
import {
  type RiskOptions,
  type RiskData,
  type Band,
  type Reading,
  type Scored,
  type Open,
  ciOf,
  mergedOnly,
  inBand,
  bandRows,
  verdict,
  BANDS,
  shown,
  brokeRate,
} from './risk.ts';
import { next, dots } from './riskViews.ts';

type Comment = { body?: string; issue_url: string; updated_at: string };
type OpenRow = { number: number; draft?: boolean; head: { sha: string } };

export function prRisk(options: RiskOptions): Plugin<RiskData> {
  const bandOf = (score: number): Band =>
    score >= options.high ? '高' : score >= options.middle ? '中' : '低';
  return definePlugin<RiskData>({
    name: 'pr-risk',
    title: 'PR のリスク（試作）',
    lead: 'PR のコメントに付いている点を集めたもの。点は後から書き換えられるので、読んだ時点の値。',
    async collect({ repo }) {
      const scores = new Map<number, Reading & { at: number }>();
      // oxlint-disable-next-line no-restricted-syntax -- 短いページが来るまで、次のページを読む
      for (let page = 1; ; page += 1) {
        // oxlint-disable-next-line no-await-in-loop -- 上と同じ
        const got = await repo.api(
          `issues/comments?sort=created&direction=asc&per_page=100&page=${page}`,
        );
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- GitHub の答えの形。使う列だけを書いてある
        const rows = got as Comment[];
        rows.forEach(({ body, issue_url, updated_at }) => {
          const reading = options.read(body ?? '');
          // 同じ PR に 2 つあれば、新しい方
          if (reading !== null)
            scores.set(Number(issue_url.split('/').at(-1)), {
              ...reading,
              at: Date.parse(updated_at),
            });
        });
        if (rows.length < 100) break;
      }
      const [pulls, checks] = [await repo.pulls(), await repo.checks()];
      const first = Math.min(...scores.keys());
      const scored = pulls.flatMap((pr): Scored[] => {
        const score = scores.get(pr.number)?.score;
        if (score === undefined) return [];
        const { number, title, state, merged } = pr;
        const { fails, brokeMain } = checks.get(number) ?? { fails: null, brokeMain: null };
        const url = `https://github.com/${repo.name}/pull/${number}`;
        return [
          {
            number,
            title,
            url,
            state,
            merged,
            score,
            band: bandOf(score),
            lines: pr.netAdditions + pr.netDeletions,
            fails,
            brokeMain,
          },
        ];
      });
      // 点を付け始める前の PR は、付け忘れに数えない
      const missing = pulls.filter(
        (pr) => pr.number >= first && pr.state !== 'closed' && !scores.has(pr.number),
      );

      const byNumber = new Map(pulls.map((pr) => [pr.number, pr]));
      const runs = await repo.pullRuns();
      const opened = await repo.api('pulls?state=open&per_page=100');
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- 上と同じ
      const rows = opened as OpenRow[];
      const open = rows.flatMap(({ number, draft, head }): Open[] => {
        const pr = byNumber.get(number);
        if (pr === undefined) return [];
        const own = runs.filter((run) => run.sha === head.sha);
        const got = scores.get(number);
        return [
          {
            number,
            title: pr.title,
            url: `https://github.com/${repo.name}/pull/${number}`,
            draft: draft === true,
            created: pr.created,
            lines: pr.netAdditions + pr.netDeletions,
            ci: ciOf(own),
            score: got?.score ?? null,
            look: got?.look ?? '',
            stale: got !== undefined && own.some((run) => run.start > got.at),
          },
        ];
      });
      return { scored, missing: missing.length, open };
    },
    panels({ scored, missing, open }, { repo, period }) {
      const merged = mergedOnly(scored);
      const middle = median(scored.map((pr) => pr.score));
      const highs = inBand(merged, '高');
      const steps = Array.from({ length: 10 }, (_, i) => ({
        label: `${(i / 10).toFixed(1)}〜`,
        value: scored.filter((pr) => Math.min(9, Math.floor(pr.score * 10 + 1e-9)) === i).length,
      }));
      return [
        { type: 'html', title: '次に見る PR', node: next(open, bandOf, period.now) },
        {
          type: 'text',
          text: 'CI が通っていて点の付いた PR を、点の高い順に並べた。同じ点なら、先に開いた方が上。このレポートを作った時点のもので、その後の push は入っていない。',
        },
        {
          type: 'stat',
          label: '点の付いた PR',
          value: scored.length,
          unit: '本',
          hint: `付け始めてから、付いていないのは ${missing} 本`,
        },
        {
          type: 'stat',
          label: '「高」でマージした PR',
          value: highs.length,
          unit: '本',
          hint: `点の付いたマージ済み ${merged.length} 本のうち`,
        },
        {
          type: 'stat',
          label: '点の中央値',
          value: middle === null ? null : middle.toFixed(2),
          hint: '0〜1。開いている PR も含む',
        },
        {
          type: 'html',
          title: `点と、入れた後の ${repo.branch} の CI`,
          node: dots(merged, options, repo.branch, period.now),
        },
        {
          type: 'table',
          title: '点は当たっているか',
          head: [
            '段',
            'マージした PR',
            '行の中央値',
            'PR の CI が落ちた',
            `${repo.branch} の CI が落ちた`,
          ],
          rows: bandRows(scored),
        },
        {
          type: 'text',
          text: `${verdict(scored, repo.branch).text}。落ちた回には、試験の不安定さや CI の環境が原因のものも入る。`,
        },
        { type: 'bars', title: '点の散らばり', unit: '本', points: steps },
      ];
    },
    findings: ({ scored }, { repo }) => (scored.length === 0 ? [] : [verdict(scored, repo.branch)]),
    overview: (all) => [
      {
        type: 'table',
        title: 'PR のリスク（全期間）',
        head: ['リポジトリ', '点の付いた PR', '高', '中', '低', '既定ブランチの CI が落ちた'],
        rows: all.map(({ repo, data }) => [
          repo,
          data.scored.length,
          ...BANDS.map((band) => inBand(data.scored, band).length),
          shown(brokeRate(mergedOnly(data.scored))),
        ]),
      },
      {
        type: 'text',
        text: `合わせて ${sum(all.map(({ data }) => data.scored.length))} 本。点の付け方がリポジトリで違うと、段は比べられない。`,
      },
    ],
  });
}
