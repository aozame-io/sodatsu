import { describe, expect, test } from 'bun:test';

import { ago } from './fakeGitHub.ts';
import { open, pulls } from './openData.ts';

describe('チームで使うもの', () => {
  const person = (login: string) => ({ login, type: 'User' });
  const more = {
    milestones: [
      {
        number: 3,
        title: 'v1',
        state: 'open',
        open_issues: 1,
        closed_issues: 2,
        created_at: ago(50),
        due_on: ago(-50),
      },
    ],
    'issues/events': [
      {
        id: 2,
        event: 'ready_for_review',
        issue: { number: 1 },
        actor: person('aki'),
        created_at: ago(4),
      },
      {
        id: 1,
        event: 'labeled',
        issue: { number: 1 },
        actor: person('aki'),
        label: { name: 'bug' },
        created_at: ago(5),
      },
    ],
    'pulls/1/reviews': [
      { id: 9, state: 'APPROVED', user: person('ben'), commit_id: 'x', submitted_at: ago(3) },
      { id: 10, state: 'PENDING', user: person('ben') },
    ],
    'pulls/comments': [
      { id: 7, user: person('ben'), created_at: ago(3), pull_request_url: 'https://x/pulls/1' },
    ],
    'issues/comments': [
      { id: 7, user: person('aki'), created_at: ago(2), issue_url: 'https://x/issues/1' },
    ],
    deployments: [
      {
        id: 5,
        environment: 'production',
        sha: 'x',
        ref: 'main',
        creator: person('aki'),
        created_at: ago(2),
      },
    ],
    'deployments/5/statuses': [
      { id: 2, state: 'inactive', created_at: ago(1) },
      { id: 1, state: 'success', created_at: ago(1.9) },
    ],
  };

  test('レビュー、出来事、マイルストーン、コメント、デプロイ', async () => {
    const { data } = await open({ pulls: pulls(1), more });
    expect(await data.reviews()).toMatchObject([
      { number: 1, author: { login: 'ben' }, state: 'APPROVED' },
    ]);
    const events = await data.events();
    expect(events.map(({ event, label }) => [event, label])).toEqual([
      ['ready_for_review', null],
      ['labeled', 'bug'],
    ]);
    expect(await data.milestones()).toMatchObject([
      { title: 'v1', dueAt: Date.parse(ago(-50)), closedAt: null },
    ]);
    const comments = await data.comments();
    expect(comments.map(({ kind, number }) => [kind, number])).toEqual([
      ['conversation', 1],
      ['review', 1],
    ]);
    // 次のデプロイに替わった印（inactive）は、結果ではない
    expect(await data.deployments()).toMatchObject([
      { result: 'success', finishedAt: Date.parse(ago(1.9)) },
    ]);
  });

  test('AI の記録は、コミットのものを、どのコミットのものか付きで読む', async () => {
    const message = '足す\n\nAI-Work: tool=codex; active=90s';
    const { data } = await open({ pulls: pulls(1, { message, body: 'AI-Work: tool=cursor' }) });
    const allPulls = await data.pulls();
    expect(allPulls[0]?.aiWork).toEqual([
      { tool: 'codex', model: null, seconds: 90, sha: 'web-head-1' },
    ]);
  });
});
