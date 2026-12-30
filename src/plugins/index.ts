import { UsageError } from '../errors.ts';
import type { Plugin } from '../plugin.ts';
import { advisories } from './advisories.ts';
import { agentPulls } from './agentPulls.ts';
import { aiModels, aiWork, type AiLabels } from './aiWork.ts';
import { authors } from './authors.ts';
import { branches } from './branches.ts';
import { buildSize } from './buildSize.ts';
import { ciFalls } from './ciFalls.ts';
import { ciLogs } from './ciLogs.ts';
import { ciStatus } from './ciStatus.ts';
import { ciTime } from './ciTime.ts';
import { ciWorkflows } from './ciWorkflows.ts';
import { codeChanges } from './codeChanges.ts';
import { collisions } from './collisions.ts';
import { cycleTime } from './cycleTime.ts';
import { delivery } from './delivery.ts';
import { dependencies } from './dependencies.ts';
import { deployStatus } from './deployStatus.ts';
import { direct } from './direct.ts';
import { fileChanges } from './fileChanges.ts';
import { files } from './files.ts';
import { goals } from './goals.ts';
import { issues } from './issues.ts';
import { issueStates } from './issueStates.ts';
import { type LabelGroups, labels } from './labels.ts';
import { openPulls } from './openPulls.ts';
import { outcome } from './outcome.ts';
import { outdated } from './outdated.ts';
import { output } from './output.ts';
import { people } from './people.ts';
import { pulls } from './pulls.ts';
import { releaseContents } from './releaseContents.ts';
import { requests } from './requests.ts';
import { review } from './review.ts';
import { rework } from './rework.ts';
import { ship } from './shipped.ts';
import { size } from './size.ts';
import { stalls } from './stalls.ts';
import { tests } from './tests.ts';
import { tickets } from './tickets.ts';
import { uptime } from './uptime.ts';
import { velocity } from './velocity.ts';

export type StandardOptions = {
  /** 最初は出さないもののうち、足すもの。'all' なら全部 */
  with?: 'all' | readonly string[];
  /** 外すもの */
  without?: readonly string[];
  /** どのラベルを、どの AI のツールとモデルに読むか。コミットに記録も署名も無いときだけ使う */
  ai?: AiLabels;
  /** ラベルごとの表の分け方。書くと labels も出る */
  labels?: LabelGroups;
};

/** 出す順に並べる。extra のものは、最初は出さない。誤解されやすいもの、人の名前が出るもの、使う人を選ぶもの */
const list = ({ ai, labels: groups }: StandardOptions): { plugin: Plugin; extra?: true }[] => [
  { plugin: goals },
  { plugin: output },
  { plugin: direct },
  { plugin: velocity },
  { plugin: tickets },
  { plugin: cycleTime },
  { plugin: review },
  { plugin: delivery },
  { plugin: releaseContents },
  { plugin: rework },
  { plugin: ciFalls },
  { plugin: ciLogs },
  { plugin: ciTime },
  { plugin: ciWorkflows },
  { plugin: ciStatus },
  { plugin: deployStatus },
  { plugin: uptime },
  { plugin: tests },
  { plugin: agentPulls },
  { plugin: pulls },
  { plugin: openPulls },
  { plugin: stalls },
  { plugin: branches, extra: true },
  { plugin: collisions, extra: true },
  { plugin: codeChanges },
  { plugin: size },
  { plugin: files },
  { plugin: fileChanges },
  { plugin: dependencies },
  { plugin: outdated },
  { plugin: advisories },
  { plugin: buildSize },
  { plugin: requests },
  { plugin: issueStates },
  { plugin: issues },
  { plugin: labels(groups), extra: true },
  { plugin: people },
  { plugin: authors, extra: true },
  { plugin: aiWork(ai) },
  { plugin: aiModels(ai), extra: true },
  { plugin: outcome },
];

/** そのまま公開のレポートに出してよいもの。authors は人の名前が出るので入れない */
list({}).forEach(({ plugin }) => {
  if (plugin !== authors) ship(plugin);
});

/** 最初は出さないものの名前 */
export const EXTRA: readonly string[] = list({}).flatMap(({ plugin, extra }) =>
  extra ? [plugin.name] : [],
);

/** sodatsu に付いてくるプラグイン。with に名前を書くと足せて、without に書くと外せる */
export function standard(options: StandardOptions = {}): Plugin[] {
  const { with: wanted = [], without = [] } = options;
  const all = list(options);
  const names = all.map(({ plugin }) => plugin.name);
  const wrong = [...(wanted === 'all' ? [] : wanted), ...without].find(
    (name) => !names.includes(name),
  );
  if (wrong !== undefined)
    throw new UsageError(
      `standard() に「${wrong}」という名前のプラグインは無い。あるもの: ${names.join('、')}`,
    );
  const chosen = (name: string): boolean =>
    wanted === 'all' ||
    wanted.includes(name) ||
    (name === 'labels' && options.labels !== undefined);
  return all
    .filter(
      ({ plugin, extra }) =>
        (extra !== true || chosen(plugin.name)) && !without.includes(plugin.name),
    )
    .map(({ plugin }) => plugin);
}

export { narrowed } from './narrowed.ts';
export { isStandard } from './shipped.ts';
export type { AiLabels, LabelGroups };
export {
  advisories,
  agentPulls,
  aiModels,
  aiWork,
  authors,
  branches,
  buildSize,
  ciFalls,
  ciLogs,
  ciStatus,
  ciTime,
  ciWorkflows,
  codeChanges,
  collisions,
  cycleTime,
  delivery,
  dependencies,
  deployStatus,
  direct,
  fileChanges,
  files,
  goals,
  issues,
  issueStates,
  labels,
  openPulls,
  outcome,
  outdated,
  output,
  people,
  pulls,
  releaseContents,
  requests,
  review,
  rework,
  size,
  stalls,
  tests,
  tickets,
  uptime,
  velocity,
};
