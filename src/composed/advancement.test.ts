import { expect, it } from 'vitest';
import { at, composedFixture } from './testFixtures';
import { createComposed } from './registration';
import { appendComposed, prepareWholeEvent, replayComposed } from './engine';
import { decodeMultiStageWorkspace, emptyMultiStageWorkspace } from '../infrastructure/multiStageStorage';
import { insertComposed } from './storage';

it.each([1, 2, 3, 7])('checks group A quota %i at creation', a => {
  const { e, w } = composedFixture({ mode: 'score', draws: 'allowed' }, 6);
  e.rules.perGroup.A = a;
  const create = () => createComposed(w, { ...e, at, scoring: e.group.scoring, regionSeeds: {},
    groups: e.group.groups.map(g => ({ id: g.id, participantIds: g.entryIds.map(id => e.group.entries.find(p => p.id === id)!.participantId) })) });
  if (a === 2) expect(create().group.entries).toHaveLength(24);
  else expect(create).toThrow(a === 7 ? '不超过参赛人数' : '合计为 ' + (a + 6));
});

it('keeps a legacy manual result readable and blocks new play without changing its save', () => {
  const { e } = composedFixture({ mode: 'score', draws: 'allowed' }, 6);
  const manual = { type: 'group', action: { type: 'score', matchId: 'A-1', scores: [3, 1], at, actor: 'manual', reason: 'test' } } as const;
  const old = appendComposed(e, 0, structuredClone({ ...manual, action: { ...manual.action, scores: [3, 1] as [number, number] } }));
  old.rules = { ...old.rules, perGroup: { ...old.rules.perGroup, A: 1 } };
  const raw = JSON.stringify(insertComposed(emptyMultiStageWorkspace(), old));
  const restored = decodeMultiStageWorkspace(raw);
  const event = restored.composedEvents!.find(item=>item.kind==='composed-event')!;
  expect(replayComposed(event).group.actions).toHaveLength(1);
  expect(() => prepareWholeEvent(event, 42, at)).toThrow('合计为 7');
  expect(() => appendComposed(event, 1, { type: 'group', action: { type: 'simulate', matchId: 'B-1', seed: 1, at } })).toThrow('合计为 7');
  expect(() => appendComposed(event, 1, { type: 'rules', rules: e.rules, playoffs: e.playoffs, at })).toThrow('已有结果');
  expect(JSON.stringify(restored)).toBe(raw);
});
