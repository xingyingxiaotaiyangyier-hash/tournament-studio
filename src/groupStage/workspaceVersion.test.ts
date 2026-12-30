import { expect, it } from 'vitest';
import { insertComposed } from '../composed/storage';
import { composedFixture } from '../composed/testFixtures';
import { decodeMultiStageWorkspace, MULTISTAGE_KEY, persistMultiStage } from '../infrastructure/multiStageStorage';
import { replayGroupStage } from './engine';
import type { GroupAction } from './model';
import { attachRegisteredGroupStage, updateInternalGroupStage } from './registration';
import { fixture } from './testFixtures';

it.each([7, 8])('preserves V%i across internal score, simulation, undo and reload', version => {
  const { multi, stage } = fixture();
  let state = version === 7 ? multi : insertComposed(multi, composedFixture().e);
  const composedBefore = structuredClone(state.composedEvents);
  const data = new Map<string, string>();
  const storage = { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => data.set(key, value) };
  let raw = persistMultiStage(storage, null, state);
  const at = stage.createdAt;
  const actions: GroupAction[] = [
    { type: 'score', at, matchId: 'A-1', scores: [3, 1], actor: 'operator', reason: 'manual' },
    { type: 'simulate', at, matchId: 'B-1', seed: 42 },
    { type: 'undo', at, targetAction: 1, actor: 'operator', reason: 'undo simulation' },
  ];
  for (const [revision, action] of actions.entries()) {
    const next = updateInternalGroupStage(state, stage.id, revision, action);
    expect(next.version).toBe(version);
    raw = persistMultiStage(storage, raw, next);
    state = decodeMultiStageWorkspace(data.get(MULTISTAGE_KEY)!);
    expect(state.composedEvents).toEqual(composedBefore);
    expect(state.events).toEqual(multi.events);
    const saved = state.groupStages![0]!;
    expect(saved.actions).toEqual(actions.slice(0, revision + 1));
    const { matches } = replayGroupStage(saved).tournament;
    expect(matches.find(m => m.id === 'A-1')!.result?.payload).toMatchObject({ left: 3, right: 1 });
    expect(Boolean(matches.find(m => m.id === 'B-1')!.result)).toBe(revision === 1);
  }
});

it('registers an internal stage in an existing V8 workspace without downgrading', () => {
  const { workspace, parent, multi, stage } = fixture();
  const previous = insertComposed({ ...multi, groupStages: [] }, composedFixture().e);
  const next = attachRegisteredGroupStage(workspace, previous, {
    id: stage.id, parentEventId: parent.id, name: stage.name, at: stage.createdAt, scoring: stage.scoring,
    groups: [{ id: 'A', participantIds: ['p0', 'p1'] }],
  });
  expect(next.version).toBe(8);
  expect(decodeMultiStageWorkspace(JSON.stringify(next)).composedEvents).toEqual(previous.composedEvents);
});
