import { describe, expect, it } from 'vitest';
import { decodeStoredWorkspace, encodeWorkspace, MAX_LOGICAL_BYTES, WorkspaceCapacityError } from './workspaceCodec';
import { decodeWorkspace, emptyWorkspace, persistWorkspace } from './storage';
import { createRegisteredTournament } from '../application/actions';
import { configureSimulation } from '../application/strengthSettings';
import { defaultSimulationConfig } from '../core/strength';
import { prepareSimulation, undoSimulation, simulationSnapshot } from '../application/simulation';
import { modifiedDoubleElimination10A, doubleEliminationSeriesConfig } from '../templates/modified-double-elimination-10-a';
import { exportBackup, parseBackup } from './workspaceBackup';

describe('bounded lossless local storage', () => {
  it('preserves old small JSON and exactly deduplicates repeated snapshots without shared mutable data', () => {
    expect(encodeWorkspace(JSON.stringify(emptyWorkspace()))).toBe(JSON.stringify(emptyWorkspace()));
    const repeated = { name: '中文测试', rows: Array.from({ length: 1000 }, (_, i) => ({ i, text: 'x'.repeat(30) })) };
    const raw = JSON.stringify({ history: Array(20).fill(repeated), undo: { before: JSON.stringify(repeated), after: JSON.stringify(repeated) } });
    const encoded = encodeWorkspace(raw);
    expect(encoded.length).toBeLessThan(raw.length / 4);
    expect(decodeStoredWorkspace(encoded)).toBe(raw);
    const restored = JSON.parse(decodeStoredWorkspace(encoded)); restored.history[0].rows[0].text = 'changed';
    expect(restored.history[1].rows[0].text).not.toBe('changed');
  });
  it('rejects corrupted wrappers and forward/cyclic references', () => {
    for (const value of [
      { storageFormat: 'unknown' },
      { storageFormat: 'tournament-studio-local-dedup', version: 1, logicalBytes: 5, nodes: [['a', [0]]], root: 0 },
      { storageFormat: 'tournament-studio-local-dedup', version: 99, logicalBytes: 2, nodes: [], root: 0 },
    ]) expect(() => decodeStoredWorkspace(JSON.stringify(value))).toThrow();
  });
  it('enforces growth limit without truncating or deleting any data', () => {
    const state = emptyWorkspace(); state.participants = [{ id: 'p', name: '测试', attributes: {}, extensions: { content: 'x'.repeat(MAX_LOGICAL_BYTES) } }];
    const before = JSON.stringify(emptyWorkspace()); let raw = before, writes = 0;
    const storage = { getItem: (key?: string) => key === 'tournament-studio.import-transaction.v1' || key === 'tournament-studio.migration.v1' || key === 'tournament-studio.team-deletion.v1' ? null : raw, setItem: (_: string, value: string) => { raw = value; writes++; } };
    expect(() => persistWorkspace(storage, before, state)).toThrow(WorkspaceCapacityError);
    expect(raw).toBe(before); expect(writes).toBe(0); expect(state.participants[0]!.extensions.content).toHaveLength(MAX_LOGICAL_BYTES);
    expect(parseBackup(exportBackup(state))).toEqual(state);
  });
  it('reports actual quota failure and leaves last persisted data intact', () => {
    const previous = JSON.stringify(emptyWorkspace());
    const storage = { getItem: (key?: string) => key === 'tournament-studio.import-transaction.v1' || key === 'tournament-studio.migration.v1' || key === 'tournament-studio.team-deletion.v1' ? null : previous, setItem: () => { throw new DOMException('quota', 'QuotaExceededError'); } };
    expect(() => persistWorkspace(storage, previous, { ...emptyWorkspace(), revision: 1 })).toThrow('原存档未改变');
    expect(storage.getItem()).toBe(previous);
  });
  it('rejects oversized physical values even below the logical history limit', () => {
    expect(() => encodeWorkspace(JSON.stringify({ text: 'x'.repeat(2200000) }))).toThrow('4 MiB');
  });
  it('repeated ten-player strength simulations preserve all histories, odds, portable JSON and undo', () => {
    const at = '2026-10-12T16:00:00.000Z', state = emptyWorkspace();
    state.participants = Array.from({ length: 10 }, (_, i) => ({ id: `p${i}`, name: `测量${i}`, attributes: {}, extensions: {} }));
    state.registration = state.participants.map(p => p.id);
    const workspace = createRegisteredTournament(state, 'volume', '配额测试', at, doubleEliminationSeriesConfig, modifiedDoubleElimination10A, 'score');
    let event = workspace.tournaments[0]!; const config = defaultSimulationConfig(event); config.mode = 'strength'; event = configureSimulation(event, config, at);
    let persisted: string | null = null;
    const storage = { getItem: (key?: string) => key === 'tournament-studio.import-transaction.v1' || key === 'tournament-studio.migration.v1' || key === 'tournament-studio.team-deletion.v1' ? null : persisted, setItem: (_: string, v: string) => { if (v.length > 600000) throw new DOMException('quota', 'QuotaExceededError'); persisted = v; } };
    for (let n = 0; n < 10; n++) {
      const before = event;
      event = prepareSimulation(event, 'all', n > 0, () => n % 2 ? 0.7 : 0.2, at).next;
      workspace.tournaments = [event]; const raw = persistWorkspace(storage, persisted, workspace);
      expect(decodeWorkspace(raw)).toEqual(workspace);
      expect(event.history.length).toBeGreaterThan(before.history.length);
      expect(event.simulation!.history).toHaveLength(n + 1);
      expect(JSON.parse(event.simulation!.undo!.before).simulation).toBeUndefined();
      if (n === 9) {
        expect(JSON.stringify(workspace).length).toBeGreaterThan(1000000);
        expect(raw.length).toBeLessThan(JSON.stringify(workspace).length / 3);
        const restored = parseBackup(exportBackup(decodeWorkspace(raw))).tournaments[0]!;
        expect(simulationSnapshot(undoSimulation(restored, at))).toBe(simulationSnapshot(before));
      }
    }
  }, 60000);
});
