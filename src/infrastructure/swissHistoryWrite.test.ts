import { expect, it } from 'vitest';
import { act, at, swissFixture } from '../test/phase4Fixtures';
import { replaySwissEvent } from '../application/swissActions';
import { prepareSwissBatch } from '../application/swissBatchSimulation';
import { fixture as groupFixture } from '../groupStage/testFixtures';
import { composedFixture } from '../composed/testFixtures';
import { insertComposed } from '../composed/storage';
import { decodeMultiStageWorkspace, emptyMultiStageWorkspace, MULTISTAGE_KEY, persistMultiStage } from './multiStageStorage';
import { exportMultiStageBackup, parseMultiStageBackup } from './multiStageBackup';
import type { MultiStageWorkspace } from '../domain/swissEvent';

function setup() {
  const event = swissFixture('random', 'winner', 1, 1);
  const before = { ...emptyMultiStageWorkspace(), events: [event], activeEventId: event.id };
  const played = act(event, { type: 'simulation', roundNumber: 1, matchId: 'R1M1', mode: 'match', seed: 42, at });
  const after = { ...before, events: [played], revision: 1 };
  const values = new Map<string, string>();
  const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value) };
  const initial = persistMultiStage(storage, null, before);
  const raw = persistMultiStage(storage, initial, after);
  return { event, before, played, after, storage, initial, raw };
}

it.each(['truncate', 'replace', 'omit event', 'change BO'])('rejects %s with current bytes and retains the result, start lock and history', issue => {
  const { event, before, after, storage, raw } = setup();
  const candidate: MultiStageWorkspace = structuredClone(after);
  if (issue === 'truncate') candidate.events = before.events;
  if (issue === 'replace') candidate.events = [act(event, { type: 'simulation', roundNumber: 1, matchId: 'R1M2', mode: 'match', seed: 71, at })];
  if (issue === 'omit event') { candidate.events = []; candidate.activeEventId = null; }
  if (issue === 'change BO') candidate.events[0]!.swissBo!.decisive = 5;
  expect(() => persistMultiStage(storage, raw, candidate)).toThrow(/历史|未经确认/);
  expect(storage.getItem(MULTISTAGE_KEY)).toBe(raw);
  const restored = decodeMultiStageWorkspace(raw).events[0]!;
  expect(restored.actions).toEqual(after.events[0]!.actions);
  const round = replaySwissEvent(restored).event.swiss.rounds[0]!;
  expect(round.startedAt).toBe(at);
  expect(round.matches.filter(m => m.result)).toHaveLength(1);
});

it('distinguishes stale bytes, confirmed full restore, and deletion of the reviewed snapshot', () => {
  const { before, after, played, event, storage, initial, raw } = setup();
  const deleted = { ...after, events: [], activeEventId: null };
  expect(() => persistMultiStage(storage, initial, after)).toThrow('另一页面');
  expect(() => persistMultiStage(storage, raw, deleted, { reviewedDeletion: event })).toThrow('未经确认');
  const removed = persistMultiStage(storage, raw, deleted, { reviewedDeletion: played });
  const recreated = persistMultiStage(storage, removed, after);
  const backup = parseMultiStageBackup(exportMultiStageBackup(before));
  const imported = persistMultiStage(storage, recreated, backup, { permit: { kind: 'import' } });
  expect(decodeMultiStageWorkspace(imported)).toEqual(before);
});

it.each([7, 8])('appends manual results, a simulation batch and undo in V%i alongside other stages', version => {
  const { event, storage, raw } = setup();
  const group = groupFixture().multi;
  const mixed = version === 7 ? group : insertComposed(group, composedFixture().e);
  const saved = decodeMultiStageWorkspace(raw).events[0]!;
  const manual = act(saved, { type: 'series', roundNumber: 1, matchId: 'R1M2', command: {
    kind: 'record-winner', winnerEntryId: event.entries[2]!.id, expectedMatchRevision: 0,
  }, operation: { at, actor: 'test', reason: 'manual' } });
  const batch = prepareSwissBatch(manual, 'current', 42, 'one', at).next;
  const undone = act(batch, { type: 'simulation-batch-undo', batchId: 'one', at });
  let current = raw;
  for (const e of [manual, batch, undone]) current = persistMultiStage(storage, current, { ...mixed, events: [...mixed.events, e] });
  const restored = decodeMultiStageWorkspace(current);
  expect(restored.version).toBe(version);
  expect(restored.groupStages).toEqual(mixed.groupStages);
  expect(restored.composedEvents).toEqual(mixed.composedEvents);
  expect(restored.events.at(-1)!.actions).toEqual(undone.actions);
  const round = replaySwissEvent(restored.events.at(-1)!).event.swiss.rounds[0]!;
  expect(round.startedAt).toBe(at);
  expect(round.matches.map(m => m.result)).toEqual(replaySwissEvent(manual).event.swiss.rounds[0]!.matches.map(m => m.result));
});

it('persists a history correction and its undo as appended commands', () => {
  const { after, played, storage, raw } = setup();
  const complete = prepareSwissBatch(played, 'swiss', 42, 'swiss', at).next;
  const match = replaySwissEvent(complete).event.swiss.rounds[0]!.matches[0]!;
  const decision = match.result!.decision;
  if (decision.status !== 'decided') throw Error('fixture did not finish');
  const revised = act(complete, { type: 'history-change', id: 'fix', roundNumber: 1, matchId: match.matchId, seed: 45,
    command: { kind: 'select-winner', index: 1, expectedRevision: 1, winnerEntryId: decision.loserEntryId },
    operation: { at, actor: 'test', reason: 'correction' } });
  const undone = act(revised, { type: 'history-change-undo', id: 'fix', at });
  let current = raw;
  for (const e of [complete, revised, undone]) current = persistMultiStage(storage, current, { ...after, events: [e] });
  const restored = decodeMultiStageWorkspace(current).events[0]!;
  expect(restored.actions).toEqual(undone.actions);
  expect(replaySwissEvent(restored)).toEqual(replaySwissEvent(complete));
});
