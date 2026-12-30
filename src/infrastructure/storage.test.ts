import { describe, expect, it } from 'vitest';
import { decodeWorkspace, emptyWorkspace, persistWorkspace, STORAGE_KEY } from './storage';
import { createRegisteredTournament, prepareScore } from '../application/actions';
import { assignSeed, saveParticipant } from '../core/participants';

function savedFixture() {
  let state = emptyWorkspace();
  for (let i = 1; i <= 8; i++) { state = saveParticipant(state, `p${i}`, `选手 ${i}`); state = assignSeed(state, i, `p${i}`); }
  state = createRegisteredTournament(state, 'event', '存档测试', '2026-10-10T14:00:00Z');
  state.tournaments[0] = prepareScore(state.tournaments[0]!, 'M1', '2', '0', '2026-10-10T14:01:00Z').next;
  return state;
}

describe('versioned local persistence', () => {
  it('restores profiles, registration, active event, scores and history', () => {
    const state = savedFixture();
    expect(decodeWorkspace(JSON.stringify(state))).toEqual(state);
    expect(decodeWorkspace(null)).toEqual(emptyWorkspace());
  });
  it('rejects malformed data and unsupported versions instead of replacing them', () => {
    expect(() => decodeWorkspace('{broken')).toThrow();
    expect(() => decodeWorkspace(JSON.stringify({ ...emptyWorkspace(), schemaVersion: 3 }))).toThrow();
    expect(() => decodeWorkspace(JSON.stringify({ ...emptyWorkspace(), registration: ['unknown'] }))).toThrow();
  });
  it('rejects mismatched advancement and forged score decisions', () => {
    const state = savedFixture();
    state.tournaments[0]!.matches[4]!.entryIds = ['invalid', null];
    expect(() => decodeWorkspace(JSON.stringify(state))).toThrow();
    const other = savedFixture();
    other.tournaments[0]!.matches[0]!.result!.payload.left = 0;
    expect(() => decodeWorkspace(JSON.stringify(other))).toThrow();
  });
  it('does not overwrite another tab and surfaces storage failures', () => {
    let raw: string | null = null;
    const storage = { getItem: (key: string) => { if (key === 'tournament-studio.import-transaction.v1' || key === 'tournament-studio.migration.v1' || key === 'tournament-studio.team-deletion.v1') return null; expect(key).toBe(STORAGE_KEY); return raw; }, setItem: (_: string, value: string) => { raw = value; } };
    const result = persistWorkspace(storage, null, savedFixture());
    expect(raw).toBe(result);
    expect(() => persistWorkspace(storage, null, emptyWorkspace())).toThrow('另一页面');
    expect(raw).toBe(result);
    expect(() => persistWorkspace({ getItem: (key?: string) => key === 'tournament-studio.import-transaction.v1' ? null : null, setItem: () => { throw new Error('quota exceeded'); } }, null, emptyWorkspace())).toThrow('quota');
  });
  it('can restore old events after their reusable profiles were deleted', () => {
    const state = savedFixture();
    state.participants = [];
    state.registration = Array<string>(8).fill('');
    expect(decodeWorkspace(JSON.stringify(state)).tournaments).toHaveLength(1);
  });
  it('keeps pre-fix history intact and allocates a fresh version on the next edit', () => {
    const state = savedFixture();
    let tournament = state.tournaments[0]!;
    for (const id of ['M2', 'M3', 'M4', 'M5', 'M6', 'M7']) tournament = prepareScore(tournament, id, '2', '0', '2026-10-10T15:00:00Z').next;
    tournament = prepareScore(tournament, 'M1', '0', '2', '2026-10-10T15:01:00Z').next;
    tournament = prepareScore(tournament, 'M5', '2', '0', '2026-10-10T15:02:00Z').next;
    // Emulate yesterday's duplicate version identifier without touching real data.
    const result = tournament.matches[4]!.result!;
    result.revision = 1;
    result.id = `${tournament.id}:M5:1`;
    tournament.history.at(-1)!.replacement = structuredClone(result);
    state.tournaments[0] = tournament;
    const restored = decodeWorkspace(JSON.stringify(state));
    expect(restored).toEqual(state);
    const edited = prepareScore(restored.tournaments[0]!, 'M5', '3', '0', '2026-10-11T01:00:00Z').next;
    expect(edited.matches[4]?.result?.revision).toBe(2);
    expect(edited.history.slice(0, -1)).toEqual(tournament.history);
  });
});
