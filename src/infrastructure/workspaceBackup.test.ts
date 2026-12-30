import { describe, expect, it } from 'vitest';
import { exportBackup, parseBackup, persistImport } from './workspaceBackup';
import { emptyWorkspace, STORAGE_KEY } from './storage';
import { createRegisteredTournament } from '../application/actions';
import { prepareSimulation, undoSimulation, simulationSnapshot } from '../application/simulation';
import { doubleEliminationSeriesConfig, modifiedDoubleElimination10A } from '../templates/modified-double-elimination-10-a';
import { singleElimination8 } from '../templates/single-elimination-8';

const at = '2026-10-12T12:00:00.000Z';
function fixture() {
  const state = emptyWorkspace();
  state.participants = Array.from({ length: 10 }, (_, i) => ({ id: `p${i}`, name: `选手${i}`, attributes: {}, extensions: {} }));
  state.registration = state.participants.map(p => p.id);
  const ten = createRegisteredTournament(state, 'ten', '十人存档', at, doubleEliminationSeriesConfig, modifiedDoubleElimination10A, 'winner');
  ten.tournaments[0] = prepareSimulation(ten.tournaments[0]!, 'all', false, () => .1, at).next;
  ten.registration = ten.registration.slice(0, 8);
  return createRegisteredTournament(ten, 'eight', '旧版八人', at, undefined, singleElimination8);
}
function memory(raw: string | null) {
  let value = raw; let writes = 0;
  return { getItem: (key: string) => { if (key === 'tournament-studio.import-transaction.v1' || key === 'tournament-studio.migration.v1' || key === 'tournament-studio.team-deletion.v1') return null; expect(key).toBe(STORAGE_KEY); return value; }, setItem: (_key: string, next: string) => { value = next; writes++; }, value: () => value, writes: () => writes };
}
describe('portable workspace backup', () => {
  it('exports without mutating and roundtrips all events, history, registrations and undo snapshots', () => {
    const state = fixture(), before = JSON.stringify(state);
    const raw = exportBackup(state, at);
    expect(JSON.stringify(state)).toBe(before);
    const restored = parseBackup(raw);
    expect(restored).toEqual(state);
    expect(simulationSnapshot(undoSimulation(restored.tournaments[0]!, at))).toBe(state.tournaments[0]!.simulation!.undo!.before);
    expect(parseBackup('\uFEFF' + raw)).toEqual(state);
  });
  it('roundtrips independent regions, participant regionId and reserved event fields', () => {
    const state = emptyWorkspace();
    state.regions = [{ id: 'r1', name: '中国赛区', createdAt: at, updatedAt: at, legacyEventId: 'missing' }];
    state.participants = [{ id: 'p1', name: '战队', attributes: {}, extensions: {}, regionId: 'r1' }];
    state.registration = ['p1', '', '', '', '', '', '', ''];
    const restored = parseBackup(exportBackup(state, at));
    expect(restored).toEqual(state);
    expect(restored.participants[0]?.regionId).toBe('r1');
    expect(restored.regions?.[0]?.legacyEventId).toBe('missing');
  });

  it('accepts raw V0.1–V0.4 workspaces without injecting fields', () => {
    const state = fixture();
    expect(parseBackup(JSON.stringify(state))).toEqual(state);
    expect(parseBackup(JSON.stringify(emptyWorkspace()))).toEqual(emptyWorkspace());
    expect(parseBackup(exportBackup(state)).tournaments[1]).not.toHaveProperty('scoringMode');
  });
  it.each(['{broken', 'null', '[]', '{"schemaVersion":2}', '{"format":"other","formatVersion":1}', '{"format":"tournament-studio-backup","formatVersion":2}'])('rejects broken/unsupported document %s', raw => {
    const old = JSON.stringify(emptyWorkspace()), storage = memory(old);
    expect(() => persistImport(storage, old, raw)).toThrow();
    expect(storage.value()).toBe(old); expect(storage.writes()).toBe(0);
  });
  it('rejects unknown fields at workspace, event, game and undo snapshot boundaries', () => {
    const state = fixture();
    const workspace = JSON.parse(JSON.stringify(state)); workspace.futureMode = true;
    expect(() => parseBackup(JSON.stringify(workspace))).toThrow('未知字段');
    const event = JSON.parse(JSON.stringify(state)); event.tournaments[0].strength = 999;
    expect(() => parseBackup(JSON.stringify(event))).toThrow('未知字段');
    const game = JSON.parse(JSON.stringify(state)); game.tournaments[0].matches[0].result.payload.games[0].input.future = true;
    expect(() => parseBackup(JSON.stringify(game))).toThrow('未知字段');
    const undo = JSON.parse(JSON.stringify(state));
    const before = JSON.parse(undo.tournaments[0].simulation.undo.before); before.future = true;
    undo.tournaments[0].simulation.undo.before = JSON.stringify(before);
    expect(() => parseBackup(JSON.stringify(undo))).toThrow('未知字段');
  });
  it('rejects forged advancement/results before any storage write', () => {
    const state = fixture(); state.tournaments[0]!.matches[0]!.entryIds = ['wrong', 'entry'];
    const old = JSON.stringify(emptyWorkspace()), storage = memory(old);
    expect(() => persistImport(storage, old, JSON.stringify(state))).toThrow();
    expect(storage.value()).toBe(old);
  });
  it('rejects oversized JSON and overflowing numeric values without changing data', () => {
    expect(() => parseBackup(' '.repeat(128 * 1024 * 1024 + 1))).toThrow('128 MiB');
    const state = emptyWorkspace();
    state.participants = [{ id: 'p', name: '测试', attributes: {}, extensions: { value: 1 } }];
    expect(() => parseBackup(JSON.stringify(state).replace('"value":1', '"value":1e999'))).toThrow('超出范围');
  });
  it('replaces instead of merging, preserves incoming history, and changes only workspace revision', () => {
    const incoming = fixture(); const oldState = fixture(); oldState.tournaments[0]!.name = '将被替换'; oldState.revision = 20;
    const old = JSON.stringify(oldState), storage = memory(old);
    const saved = persistImport(storage, old, exportBackup(incoming, at));
    expect(saved.state).toEqual({ ...incoming, revision: 21 });
    expect(parseBackup(storage.value()!)).toEqual(saved.state);
    expect(storage.writes()).toBe(1);
    expect(() => persistImport(storage, old, exportBackup(incoming))).toThrow('已变化');
    expect(storage.writes()).toBe(1);
  });
  it('preview/cancel performs no write and stale previews cannot overwrite new data', () => {
    const old = JSON.stringify(emptyWorkspace()), storage = memory(old);
    parseBackup(exportBackup(fixture()));
    expect(storage.writes()).toBe(0);
    storage.setItem(STORAGE_KEY, JSON.stringify({ ...emptyWorkspace(), revision: 1 }));
    expect(() => persistImport(storage, old, exportBackup(fixture()))).toThrow('已变化');
    expect(storage.writes()).toBe(1);
  });
  it('preserves original data on quota failure and refuses replacing unreadable current data', () => {
    const old = JSON.stringify(emptyWorkspace());
    const storage = { getItem: (key?: string) => key === 'tournament-studio.import-transaction.v1' || key === 'tournament-studio.migration.v1' || key === 'tournament-studio.team-deletion.v1' ? null : old, setItem: () => { throw new Error('QuotaExceededError'); } };
    expect(() => persistImport(storage, old, exportBackup(fixture()))).toThrow('Quota');
    expect(storage.getItem()).toBe(old);
    const corrupt = memory('corrupt');
    expect(() => persistImport(corrupt, 'corrupt', exportBackup(emptyWorkspace()))).toThrow();
    expect(corrupt.writes()).toBe(0);
  });
});
