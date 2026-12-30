import { describe, expect, it } from 'vitest';
import { createRegisteredTournament } from './actions';
import { simulateNextGame, undoLastSimulatedGame, lastGameUndoError, prepareSimulation } from './simulation';
import { prepareSeriesChange, seriesPayload, commitSeriesPreview } from './seriesActions';
import { configureSimulation } from './strengthSettings';
import { defaultSimulationConfig } from '../core/strength';
import { defaultSeriesConfig } from '../core/scorekeeping/config';
import { emptyWorkspace, decodeWorkspace } from '../infrastructure/storage';
import { exportBackup, parseBackup } from '../infrastructure/workspaceBackup';
import { singleElimination8 } from '../templates/single-elimination-8';
import { modifiedDoubleElimination8A } from '../templates/modified-double-elimination-8-a';
import { modifiedDoubleElimination10A } from '../templates/modified-double-elimination-10-a';
import type { Tournament } from '../domain/models';
const at = '2026-10-13T10:00:00Z';
function fixture(bo = 3, mode: 'score' | 'winner' = 'winner', probability: 'random' | 'strength' | 'grade' = 'random', template = singleElimination8) {
  const s = emptyWorkspace(); s.participants = Array.from({ length: template.entrantCount }, (_, i) => ({ id: `p${i}`, name: `队${i}`, attributes: {}, extensions: {} })); s.registration = s.participants.map(p => p.id);
  const t = createRegisteredTournament(s, 'step', '逐局测试', at, { ...structuredClone(defaultSeriesConfig), defaultBestOf: bo }, template, mode).tournaments[0]!;
  return configureSimulation(t, { ...defaultSimulationConfig(t), version: 2, mode: probability, grades: Object.fromEntries(t.entries.map(e => [e.id, 'B'])) }, at);
}
function restore(t: Tournament) {
  const state = { ...emptyWorkspace(), tournaments: [t], activeTournamentId: t.id };
  expect(decodeWorkspace(JSON.stringify(state))).toEqual(state);
  return parseBackup(exportBackup(state)).tournaments[0]!;
}
describe('single-game simulation', () => {
  for (const mode of ['score', 'winner'] as const) for (const probability of ['random', 'strength', 'grade'] as const) it.each([1, 3, 5])(`${mode} ${probability} BO%s advances only at threshold, persists and reverses`, bo => {
    let t = fixture(bo, mode, probability);
    const needed = (bo + 1) / 2;
    for (let i = 1; i <= needed; i++) {
      const old = JSON.stringify(t);
      const next = simulateNextGame(t, 'M1', () => .1, at);
      expect(JSON.stringify(t)).toBe(old); t = restore(next);
      expect(seriesPayload(t.matches[0]!.result!).games).toHaveLength(i);
      expect(t.simulation!.history.at(-1)!.draws).toHaveLength(1);
      expect(t.simulation!.undo).toBeUndefined();
      expect(t.matches[0]!.status === 'completed').toBe(i === needed);
      expect(t.matches[4]!.entryIds[0] !== null).toBe(i === needed);
    }
    expect(() => simulateNextGame(t, 'M1')).toThrow();
    for (let i = needed - 1; i >= 0; i--) {
      t = restore(undoLastSimulatedGame(t, 'M1', at));
      expect(t.matches[0]!.status).not.toBe('completed');
      expect(t.matches[4]!.entryIds[0]).toBeNull();
      expect(t.matches[0]!.result ? seriesPayload(t.matches[0]!.result!).games.length : 0).toBe(i);
    }
    expect(() => undoLastSimulatedGame(t, 'M1')).toThrow();
  });
  it('preserves a manual 1:1 prefix, applies changed odds only to future games, and continues fast simulation', () => {
    let t = fixture(5);
    const pair = t.matches[0]!.entryIds;
    for (const winner of pair) t = prepareSeriesChange(t, 'M1', { kind: 'record-winner', winnerEntryId: winner!, expectedMatchRevision: t.matches[0]!.result?.revision ?? 0 }, { actor: '裁判', reason: '人工', at }).next;
    const manual = seriesPayload(t.matches[0]!.result!).games;
    expect(lastGameUndoError(t, 'M1')).toMatch(/人工/);
    t = simulateNextGame(t, 'M1', () => .1, at);
    const firstDraw = structuredClone(t.simulation!.history[0]!.draws);
    t = configureSimulation(t, { ...t.simulationConfig!, mode: 'strength', ratings: Object.fromEntries(t.entries.map(e => [e.id, e.id === pair[0] ? 0 : 3000])) }, at);
    t = simulateNextGame(t, 'M1', () => .1, at);
    expect(t.simulation!.history[0]!.draws).toEqual(firstDraw);
    expect(t.simulation!.history.at(-1)!.draws![0]!.probability).toBeLessThan(.001);
    expect(seriesPayload(t.matches[0]!.result!).games.slice(0, 2)).toEqual(manual);
    const config = structuredClone(t.simulationConfig);
    t = restore(undoLastSimulatedGame(t, 'M1', at)); expect(t.simulationConfig).toEqual(config);
    t = prepareSimulation(t, 'M1', false, () => .1, at).next;
    expect(t.matches[0]!.status).toBe('completed'); expect(seriesPayload(t.matches[0]!.result!).games.slice(0, 2)).toEqual(manual);
    restore(t);
  });
  it('rejects downstream dependence, pending adjudication, stale submission and invalid random values', () => {
    let t = fixture(1);
    t = simulateNextGame(t, 'M1', () => .1, at); t = simulateNextGame(t, 'M2', () => .1, at); t = simulateNextGame(t, 'M5', () => .1, at);
    expect(() => undoLastSimulatedGame(t, 'M1')).toThrow('后续');
    const fresh = fixture(3, 'score');
    const pending = prepareSeriesChange(fresh, 'M1', { kind: 'record', scores: [['50'], ['50']] }, { actor: '裁判', reason: '平局', at }).next;
    expect(() => simulateNextGame(pending, 'M1')).toThrow('待裁定');
    expect(() => simulateNextGame(fresh, 'M5')).toThrow();
    expect(() => simulateNextGame(fresh, 'M1', () => NaN)).toThrow();
    const next = simulateNextGame(fresh, 'M1', () => .1, at);
    expect(() => commitSeriesPreview(next, JSON.stringify(fresh), next)).toThrow('变化');
  });
  it('upgrades old series only upon explicit simulation, keeps old games and avoids whole-event undo snapshots', () => {
    let t = fixture(3); delete t.simulationConfig; delete t.strengthHistory; t.schemaVersion = 1;
    const partial = prepareSeriesChange(t, 'M1', { kind: 'record-winner', winnerEntryId: t.matches[0]!.entryIds[0]!, expectedMatchRevision: 0 }, { actor: '裁判', reason: '旧记录', at }).next;
    const savedGame = seriesPayload(partial.matches[0]!.result!).games[0];
    const upgraded = restore(simulateNextGame(partial, 'M1', () => .1, at));
    expect(seriesPayload(upgraded.matches[0]!.result!).games[0]).toEqual(savedGame);
    expect(partial.schemaVersion).toBe(1);
    const old = JSON.stringify(t); const sizes = [];
    for (let i = 0; i < 30; i++) {
      t = simulateNextGame(t, 'M1', () => .1, at);
      expect(t.simulation!.undo).toBeUndefined(); t = undoLastSimulatedGame(t, 'M1', at);
      expect(t.simulation!.undo).toBeUndefined();
      if ([9, 19, 29].includes(i)) sizes.push(JSON.stringify(t).length);
    }
    expect(JSON.parse(old).schemaVersion).toBe(1); expect(t.schemaVersion).toBe(2);
    expect(sizes[2]! - sizes[1]!).toBeLessThan((sizes[1]! - sizes[0]!) * 1.15);
    restore(t);
    const legacy = fixture(); delete legacy.seriesConfig;
    expect(() => simulateNextGame(legacy, 'M1')).toThrow('旧版');
  });
  it.each([singleElimination8, modifiedDoubleElimination8A, modifiedDoubleElimination10A])('$id completes through the shared graph', template => {
    let t = fixture(3, 'winner', 'grade', template);
    while (t.status !== 'completed') {
      const m = t.matches.find(m => m.status !== 'completed' && m.status !== 'blocked')!;
      t = simulateNextGame(t, m.id, () => .1, at);
    }
    expect(t.matches.every(m => m.status === 'completed')).toBe(true); restore(t);
  });
});
