import { describe, expect, it } from 'vitest';
import { emptyWorkspace } from '../infrastructure/storage';
import { deleteParticipant, saveParticipant } from '../core/participants';
import {
  archiveRegion, createRegion, deleteRegion, listRegions, regionEventCount, regionMembers,
  renameRegion, setParticipantRegion, transferParticipantRegion, unarchiveRegion,
} from './regions';

const at = '2026-11-01T00:00:00.000Z';

function stateWithTeams() {
  let state = emptyWorkspace();
  state = saveParticipant(state, 'a', 'Alpha');
  state = saveParticipant(state, 'b', 'Beta');
  return state;
}

describe('V0.9 independent regions', () => {
  it('creates independent regions and allows duplicate names without merging', () => {
    const state = createRegion(stateWithTeams(), '中国赛区', at, 'r1');
    const next = createRegion(state, '中国赛区', at, 'r2');
    expect(listRegions(next).map(region => region.name)).toEqual(['中国赛区', '中国赛区']);
    expect(listRegions(next).map(region => region.id)).toEqual(['r1', 'r2']);
    expect(listRegions(next).every(region => region.legacyEventId === undefined)).toBe(true);
  });

  it('stores membership only on Participant.regionId and moves a team atomically', () => {
    let state = createRegion(stateWithTeams(), 'A', at, 'r1');
    state = createRegion(state, 'B', at, 'r2');
    state = setParticipantRegion(state, 'a', 'r1', at);
    expect(regionMembers(state, 'r1').map(person => person.id)).toEqual(['a']);
    state = transferParticipantRegion(state, 'a', 'r2', at);
    expect(regionMembers(state, 'r1')).toEqual([]);
    expect(regionMembers(state, 'r2').map(person => person.id)).toEqual(['a']);
    expect(state.participants.find(person => person.id === 'a')?.regionId).toBe('r2');
  });

  it('supports unassigned teams and removes regionId on unassign', () => {
    let state = createRegion(stateWithTeams(), 'A', at, 'r1');
    state = setParticipantRegion(state, 'a', 'r1', at);
    state = setParticipantRegion(state, 'a', null, at);
    expect(state.participants.find(person => person.id === 'a')?.regionId).toBeUndefined();
    expect(regionMembers(state, 'r1')).toEqual([]);
  });

  it('archives, renames and unarchives regions', () => {
    let state = createRegion(stateWithTeams(), 'A', at, 'r1');
    state = renameRegion(state, 'r1', 'B', at);
    expect(listRegions(state)[0]?.name).toBe('B');
    state = archiveRegion(state, 'r1', at);
    expect(listRegions(state)[0]?.archivedAt).toBe(at);
    expect(() => setParticipantRegion(state, 'a', 'r1', at)).toThrow('已归档');
    state = unarchiveRegion(state, 'r1', at);
    expect(listRegions(state)[0]?.archivedAt).toBeUndefined();
    expect(setParticipantRegion(state, 'a', 'r1', at).participants.find(person => person.id === 'a')?.regionId).toBe('r1');
  });

  it('deletes an empty region, unassigns its teams and never deletes the team profile', () => {
    let state = createRegion(stateWithTeams(), 'A', at, 'r1');
    state = setParticipantRegion(state, 'a', 'r1', at);
    expect(regionEventCount(state, 'r1')).toBe(0);
    state = deleteRegion(state, 'r1');
    expect(listRegions(state)).toEqual([]);
    expect(state.participants.map(person => person.id)).toEqual(['a', 'b']);
    expect(state.participants.find(person => person.id === 'a')?.regionId).toBeUndefined();
  });

  it('removing a team profile clears its membership but keeps region records', () => {
    let state = createRegion(stateWithTeams(), 'A', at, 'r1');
    state = setParticipantRegion(state, 'a', 'r1', at);
    state = deleteParticipant(state, 'a');
    expect(listRegions(state).map(region => region.id)).toEqual(['r1']);
    expect(state.participants.map(person => person.id)).toEqual(['b']);
    expect(regionMembers(state, 'r1')).toEqual([]);
  });
});
