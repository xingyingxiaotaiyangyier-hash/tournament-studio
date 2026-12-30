import { describe, expect, it } from 'vitest';
import { emptyWorkspace } from '../infrastructure/storage';
import { emptyMultiStageWorkspace } from '../infrastructure/multiStageStorage';
import { createRegisteredTournament, prepareScore } from './actions';
import { saveParticipant } from '../core/participants';
import { singleElimination8 } from '../templates/single-elimination-8';
import { lockAndDeleteTeam } from './teamDeletion';
import { deleteTeamWithLock, recoverPendingTeamDeletion } from '../infrastructure/teamDeletionTransaction';
import { TEAM_DELETION_JOURNAL_KEY, WORKSPACE_KEY, MULTISTAGE_KEY, assertWriteAllowed } from '../infrastructure/storageGate';
import { sha256Hex } from '../infrastructure/migrationTransaction';
import { appendSwissAction, replaySwissEvent } from './swissActions';
import { prepareSwissBatch } from './swissBatchSimulation';
import { at, finishSwiss, swissFixture } from '../test/phase4Fixtures';

function workspace(completed = true) {
  const state = emptyWorkspace();
  state.participants = Array.from({ length: 8 }, (_, index) => ({ id: `p${index}`, name: `战队${index}`, attributes: {}, extensions: {} }));
  state.registration = state.participants.map(person => person.id);
  let next = createRegisteredTournament(state, 'event', '删除测试赛事', at, undefined, singleElimination8);
  if (completed) {
    let tournament = next.tournaments[0]!;
    for (const definition of tournament.template.matches) tournament = prepareScore(tournament, definition.id, '2', '0', at).next;
    next = { ...next, tournaments: [tournament] };
  }
  return next;
}

function memory(workspaceRaw: string | null, multiRaw: string | null, failMulti = false) {
  const map = new Map<string, string>();
  if (workspaceRaw !== null) map.set(WORKSPACE_KEY, workspaceRaw);
  if (multiRaw !== null) map.set(MULTISTAGE_KEY, multiRaw);
  let failed = false;
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (failMulti && key === MULTISTAGE_KEY && !failed) { failed = true; throw new DOMException('quota', 'QuotaExceededError'); }
      map.set(key, value);
    },
    removeItem: (key: string) => { map.delete(key); },
    map,
  };
}

describe('V0.9 protected team deletion', () => {
  it('blocks deletion while any event is incomplete, without locking or writing', async () => {
    const state = workspace(false);
    const raw = JSON.stringify(state);
    const storage = memory(raw, null);
    await expect(deleteTeamWithLock(storage, 'p0', at)).rejects.toThrow('未完成');
    expect(storage.map.get(WORKSPACE_KEY)).toBe(raw);
    expect(storage.map.get(TEAM_DELETION_JOURNAL_KEY)).toBeUndefined();
    expect(storage.map.get(MULTISTAGE_KEY)).toBeUndefined();
  });

  it('locks complete unlocked events and removes only the profile, preserving snapshots', async () => {
    const state = workspace(true);
    const snapshot = state.tournaments[0]!.entries.find(entry => entry.participantId === 'p0')!;
    const raw = JSON.stringify(state);
    const storage = memory(raw, null);
    const result = await deleteTeamWithLock(storage, 'p0', at);
    expect(result.workspace.participants.some(person => person.id === 'p0')).toBe(false);
    const event = result.workspace.tournaments[0]!;
    expect(event.lockedAt).toBe(at);
    expect(event.entries.find(entry => entry.participantId === 'p0')).toEqual(snapshot);
    expect(storage.map.get(TEAM_DELETION_JOURNAL_KEY)).toBeUndefined();
    expect(result.multi.version).toBe(6);
  });

  it('rolls back both keys when the second write fails', async () => {
    const state = workspace(true);
    const raw = JSON.stringify(state);
    const storage = memory(raw, null, true);
    await expect(deleteTeamWithLock(storage, 'p0', at)).rejects.toThrow();
    expect(storage.map.get(WORKSPACE_KEY)).toBe(raw);
    expect(storage.map.get(MULTISTAGE_KEY)).toBeUndefined();
    expect(storage.map.get(TEAM_DELETION_JOURNAL_KEY)).toBeUndefined();
  });

  it('recovers a partial transaction to the before state', async () => {
    const state = workspace(true);
    const beforeRaw = JSON.stringify(state);
    const after = lockAndDeleteTeam(state, emptyMultiStageWorkspace(), 'p0', at);
    const afterWorkspace = { ...after.workspace, revision: after.workspace.revision + 1 };
    const afterMulti = { ...after.multi, revision: after.multi.revision + 1 };
    const afterWorkspaceRaw = JSON.stringify(afterWorkspace);
    const afterMultiRaw = JSON.stringify(afterMulti);
    const journal = {
      version: 1, id: 'tx', at, participantId: 'p0', phase: 'writing',
      before: { workspaceRaw: beforeRaw, workspaceHash: await sha256Hex(beforeRaw), multiRaw: null, multiHash: null },
      after: { workspaceRaw: afterWorkspaceRaw, workspaceHash: await sha256Hex(afterWorkspaceRaw), multiRaw: afterMultiRaw, multiHash: await sha256Hex(afterMultiRaw) },
    };
    const storage = memory(afterWorkspaceRaw, null);
    storage.map.set(TEAM_DELETION_JOURNAL_KEY, JSON.stringify(journal));
    expect(recoverPendingTeamDeletion(storage)).toBe(true);
    expect(storage.map.get(WORKSPACE_KEY)).toBe(beforeRaw);
    expect(storage.map.get(MULTISTAGE_KEY)).toBeUndefined();
    expect(storage.map.get(TEAM_DELETION_JOURNAL_KEY)).toBeUndefined();
  });

  it('keeps name, logo and region snapshots when the current profile changes', () => {
    const state = workspace(true);
    const original = structuredClone(state.tournaments[0]!.entries.find(entry => entry.participantId === 'p0')!);
    let changed = saveParticipant(state, 'p0', '改名后的战队');
    changed = { ...changed, participants: changed.participants.map(person => person.id === 'p0' ? { ...person, avatarUrl: 'data:image/png;base64,AA==' } : person) };
    const entry = changed.tournaments[0]!.entries.find(item => item.participantId === 'p0')!;
    expect(entry.displayName).toBe(original.displayName);
    expect(entry.avatarUrl).toBe(original.avatarUrl);
    expect(entry.regionName).toBe(original.regionName);
  });

  it('blocks deletion for an incomplete Swiss event without writing', async () => {
    const event = swissFixture();
    const multi = { ...emptyMultiStageWorkspace(), events: [event], activeEventId: event.id };
    const state = emptyWorkspace();
    state.participants = [{ id: event.entries[0]!.participantId, name: '瑞士队', attributes: {}, extensions: {} }];
    state.registration = [event.entries[0]!.participantId, '', '', '', '', '', '', ''];
    const storage = memory(JSON.stringify(state), JSON.stringify(multi));
    await expect(deleteTeamWithLock(storage, event.entries[0]!.participantId, at)).rejects.toThrow('未完成');
    expect(storage.map.get(TEAM_DELETION_JOURNAL_KEY)).toBeUndefined();
    expect(storage.map.get(MULTISTAGE_KEY)).toBe(JSON.stringify(multi));
  });

  it('locks a completed Swiss event before deleting its team', async () => {
    let event = finishSwiss(swissFixture());
    event = appendSwissAction(event, event.actions.length, {
      type: 'playoff-confirm', configuration: { format: 'single-elimination-8', drawMethod: 'random' },
      seed: 33, seriesConfig: event.seriesConfig, at,
    });
    event = prepareSwissBatch(event, 'champion', 123, 'delete-swiss', at).next;
    expect(replaySwissEvent(event).event.playoffs.status).toBe('completed');
    const multi = { ...emptyMultiStageWorkspace(), events: [event], activeEventId: event.id };
    const state = emptyWorkspace();
    state.participants = event.entries.map(entry => ({ id: entry.participantId, name: entry.displayName, attributes: {}, extensions: {} }));
    state.registration = state.participants.slice(0, 8).map(person => person.id);
    const snapshot = event.entries[0]!;
    const storage = memory(JSON.stringify(state), JSON.stringify(multi));
    const result = await deleteTeamWithLock(storage, snapshot.participantId, at);
    expect(result.workspace.participants.some(person => person.id === snapshot.participantId)).toBe(false);
    expect(result.multi.events[0]!.lockedAt).toBe(at);
    expect(result.multi.events[0]!.entries.find(entry => entry.id === snapshot.id)).toEqual(snapshot);
  });
});

// Inject external writes at both transaction boundaries, for either formal key.
describe('team deletion external-update protection', () => {
  for (const boundary of ['between', 'after'] as const) for (const externalKey of [WORKSPACE_KEY, MULTISTAGE_KEY]) {
    it(boundary + ' writes preserves external ' + externalKey + ' and blocks recovery', async () => {
      const state = emptyWorkspace();
      state.participants = [{ id: 'p', name: '队伍', attributes: {}, extensions: {} }];
      const before = JSON.stringify(state);
      const multiBefore = JSON.stringify(emptyMultiStageWorkspace());
      const storage = memory(before, multiBefore);
      const external = JSON.stringify({ ...JSON.parse(externalKey === WORKSPACE_KEY ? before : multiBefore), revision: 42 });
      const set = storage.setItem;
      storage.setItem = (key, value) => {
        set(key, value);
        if (key === (boundary === 'between' ? WORKSPACE_KEY : MULTISTAGE_KEY)) storage.map.set(externalKey, external);
      };
      await expect(deleteTeamWithLock(storage, 'p', at)).rejects.toThrow('外部修改');
      expect(storage.getItem(externalKey)).toBe(external);
      expect(storage.getItem(TEAM_DELETION_JOURNAL_KEY)).not.toBeNull();
      const snapshot = [...storage.map];
      expect(() => assertWriteAllowed(storage)).toThrow();
      expect(() => recoverPendingTeamDeletion(storage)).toThrow('状态不明');
      expect([...storage.map]).toEqual(snapshot);
      if (boundary === 'between' && externalKey === WORKSPACE_KEY) expect(storage.getItem(MULTISTAGE_KEY)).toBe(multiBefore);
    });
  }
});
