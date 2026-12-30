import { expect, it, vi } from 'vitest';
import { at, composedFixture } from './testFixtures';
import { appendComposed, prepareWholeEvent, prepareComposedTarget, replayComposed } from './engine';
import { replayGroupStage } from '../groupStage/engine';

it('incremental replay equals a fresh cold replay after repeated actions, batches and undo', async () => {
  let { e } = composedFixture({ mode: 'bo', bestOf: 3 }, 3);
  for (const [index, match] of replayGroupStage(e.group).tournament.matches.entries()) {
    e = appendComposed(e, e.actions.length, { type: 'group', action: { type: 'simulate', matchId: match.id, seed: 31 + index, at } });
  }
  for (let i = 0; i < 3; i++) {
    e = prepareWholeEvent(e, 29, at).next;
    e = appendComposed(e, e.actions.length, { type: 'undo', target: e.actions.length - 1, at, reason: '撤销批次' });
  }
  const expected = replayComposed(e), raw = JSON.stringify(e);
  vi.resetModules();
  const cold = await import('./engine');
  expect(cold.replayComposed(JSON.parse(raw))).toEqual(expected);
  expect(JSON.stringify(e)).toBe(raw);
});

it('group target does not invent dependencies and can undo its whole transaction', () => {
  const { e } = composedFixture();
  const result = prepareComposedTarget(e, { stageId: e.group.id, matchId: 'B-2' }, 42, at);
  expect(result.steps).toBe(1);
  expect(replayGroupStage(replayComposed(result.next).group).tournament.matches.filter(m => m.result).map(m => m.id)).toEqual(['B-2']);
  expect(() => prepareComposedTarget(result.next, { stageId: e.group.id, matchId: 'B-2' }, 1, at)).toThrow('完成');
  const undone = appendComposed(result.next, 1, { type: 'undo', target: 0, at, reason: '撤销' });
  expect(replayComposed(undone).group).toEqual(e.group);
  expect(() => prepareComposedTarget({ ...e, playoffs: null }, { stageId: 'playoffs', matchId: 'M7' }, 1, at)).toThrow('配置');
});

it('playoff target only runs real dependencies and protects upstream results', () => {
  const { e } = composedFixture({ mode: 'bo', bestOf: 1 }, 2);
  const completed = prepareWholeEvent(e, 42, at);
  if (completed.action.type !== 'batch') throw Error('batch expected');
  const steps = completed.action.steps.slice(0, completed.action.steps.findIndex(s => s.type === 'playoff'));
  const started = appendComposed(e, 0, { ...completed.action, steps });
  const before = replayComposed(started);
  const next = prepareComposedTarget(started, { stageId: 'playoffs', matchId: 'M5' }, 99, at);
  const view = replayComposed(next.next);
  expect(view.tournament!.matches.filter(m => m.result).map(m => m.id)).toEqual(['M1', 'M2', 'M5']);
  expect(view.group).toEqual(before.group);
  expect(() => appendComposed(next.next, 2, { type: 'group', action: { type: 'simulate', matchId: 'A-1', seed: 1, at } })).toThrow('依赖');
});

it('continues past recorded group scores to the selected semifinal, saving exactly the reviewed batch', () => {
  const { e } = composedFixture({ mode: 'score', draws: 'allowed' }, 6);
  const started = appendComposed(e, 0, { type: 'group', action: {
    type: 'score', matchId: 'A-1', scores: [2, 1], at, actor: 'referee', reason: '人工比分',
  } });
  const plan = prepareComposedTarget(started, { stageId: 'playoffs', matchId: 'M5' }, 42, at);
  if (plan.action.type !== 'batch') throw Error('Expected batch');
  const groupSteps = plan.action.steps.filter(step => step.type === 'group');
  expect(groupSteps).toHaveLength(59);
  expect(plan.action.steps.filter(s => s.type === 'playoff').map(s => s.action)).toMatchObject([
    { matchId: 'M1' }, { matchId: 'M2' }, { matchId: 'M5' },
  ]);
  const saved = appendComposed(started, 1, JSON.parse(JSON.stringify(plan.action)));
  expect(replayComposed(saved).tournament).toEqual(plan.preview);
  const restored = appendComposed(saved, 2, { type: 'undo', target: 1, reason: '撤销批次', at });
  expect(replayComposed(restored).group).toEqual(replayComposed(started).group);
  expect(replayComposed(restored).tournament).toEqual(replayComposed(started).tournament);
});
