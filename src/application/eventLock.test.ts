import { describe, expect, it } from 'vitest';
import { emptyWorkspace } from '../infrastructure/storage';
import { emptyMultiStageWorkspace, MULTISTAGE_KEY } from '../infrastructure/multiStageStorage';
import { createRegisteredTournament, prepareScore } from './actions';
import { appendSwissAction, replaySwissEvent } from './swissActions';
import { prepareSwissBatch } from './swissBatchSimulation';
import { at, finishSwiss, swissFixture } from '../test/phase4Fixtures';
import { singleElimination8 } from '../templates/single-elimination-8';
import { deleteTournament } from './tournamentManagement';
import {
  assertLockedSwissPreserved, assertLockedTournamentsPreserved, isSwissEventComplete,
  lockSwissEvent, lockTournament,
} from './eventLock';

function completedLegacy() {
  const workspace = emptyWorkspace();
  workspace.participants = Array.from({ length: 8 }, (_, index) => ({ id: `p${index}`, name: `队${index}`, attributes: {}, extensions: {} }));
  workspace.registration = workspace.participants.map(person => person.id);
  let state = createRegisteredTournament(workspace, 'locked-event', '锁定测试', at, undefined, singleElimination8);
  let tournament = state.tournaments[0]!;
  for (const definition of tournament.template.matches) {
    tournament = prepareScore(tournament, definition.id, '2', '0', at).next;
  }
  state = { ...state, tournaments: [tournament] };
  return state;
}

function completedSwiss() {
  let event = finishSwiss(swissFixture());
  event = appendSwissAction(event, event.actions.length, {
    type: 'playoff-confirm', configuration: { format: 'single-elimination-8', drawMethod: 'random' },
    seed: 33, seriesConfig: event.seriesConfig, at,
  });
  const batch = prepareSwissBatch(event, 'champion', 123, 'lock-batch', at).next;
  expect(replaySwissEvent(batch).event.playoffs.status).toBe('completed');
  return { ...emptyMultiStageWorkspace(), events: [batch], activeEventId: batch.id };
}

describe('V0.9 event locking', () => {
  it('locks only a completed tournament and then makes it immutable', () => {
    const workspace = completedLegacy();
    expect(workspace.tournaments[0]!.status).toBe('completed');
    const locked = lockTournament(workspace, 'locked-event', at);
    expect(locked.tournaments[0]!.lockedAt).toBe(at);
    expect(() => lockTournament(locked, 'locked-event', at)).toThrow('已经锁定');
    expect(() => lockTournament(emptyWorkspace(), 'locked-event', at)).toThrow('不存在');
    const incomplete = structuredClone(workspace);
    incomplete.tournaments[0]!.status = 'active';
    expect(() => lockTournament(incomplete, 'locked-event', at)).toThrow('全部比赛完成');
    const modified = structuredClone(locked);
    modified.tournaments[0]!.name = '改名';
    expect(() => assertLockedTournamentsPreserved(locked, modified)).toThrow('已锁定');
    const removed = structuredClone(locked);
    removed.tournaments = [];
    expect(() => assertLockedTournamentsPreserved(locked, removed)).toThrow('已锁定');
    const unlocked = structuredClone(locked);
    delete unlocked.tournaments[0]!.lockedAt;
    expect(() => assertLockedTournamentsPreserved(locked, unlocked)).toThrow('已锁定');
    expect(() => deleteTournament(locked, 'locked-event', JSON.stringify(locked.tournaments[0]))).toThrow('已锁定赛事不能删除');
    const unrelated = structuredClone(locked);
    unrelated.participants[0]!.name = '其他队伍';
    expect(() => assertLockedTournamentsPreserved(locked, unrelated)).not.toThrow();
  });

  it('locks a completed Swiss event and protects it', () => {
    const workspace = completedSwiss();
    const event = workspace.events[0]!;
    expect(isSwissEventComplete(event)).toBe(true);
    const locked = lockSwissEvent(workspace, event.id, at);
    expect(locked.events[0]!.lockedAt).toBe(at);
    const modified = structuredClone(locked);
    modified.events[0]!.name = '改名';
    expect(() => assertLockedSwissPreserved(locked, modified)).toThrow('已锁定');
    expect(() => lockSwissEvent({ ...workspace, events: [] }, event.id, at)).toThrow('不存在');
  });

  it('data layer refuses writes that modify or remove a locked event', async () => {
    const { persistWorkspace } = await import('../infrastructure/storage');
    const { persistMultiStage } = await import('../infrastructure/multiStageStorage');
    const workspace = lockTournament(completedLegacy(), 'locked-event', at);
    const workspaceRaw = JSON.stringify(workspace);
    const changed = structuredClone(workspace);
    changed.tournaments[0]!.name = '非法修改';
    const workspaceStorage = {
      getItem: (key: string) => key === 'tournament-studio.workspace.v1' ? workspaceRaw : null,
      setItem: () => { throw new Error('should not write'); },
    };
    expect(() => persistWorkspace(workspaceStorage, workspaceRaw, changed)).toThrow('已锁定');
    const multi = completedSwiss();
    const lockedMulti = lockSwissEvent(multi, multi.events[0]!.id, at);
    const multiRaw = JSON.stringify(lockedMulti);
    const changedMulti = structuredClone(lockedMulti);
    changedMulti.events[0]!.name = '非法修改';
    const multiStorage = {
      getItem: (key: string) => key === MULTISTAGE_KEY ? multiRaw : null,
      setItem: () => { throw new Error('should not write'); },
    };
    expect(() => persistMultiStage(multiStorage, multiRaw, changedMulti)).toThrow('已锁定');
  });
});
