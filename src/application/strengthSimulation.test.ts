import { describe, expect, it } from 'vitest';
import { defaultSimulationConfig, parseRating, strengthProbability, validateSimulationConfig } from '../core/strength';
import { configureSimulation } from './strengthSettings';
import { createRegisteredTournament } from './actions';
import { prepareSimulation, undoSimulation, canUndoSimulation, simulationSnapshot } from './simulation';
import { commitSeriesPreview, prepareSeriesChange, seriesPayload } from './seriesActions';
import { defaultSeriesConfig } from '../core/scorekeeping/config';
import { emptyWorkspace, decodeWorkspace } from '../infrastructure/storage';
import { exportBackup, parseBackup } from '../infrastructure/workspaceBackup';
import { singleElimination8 } from '../templates/single-elimination-8';
import { modifiedDoubleElimination8A } from '../templates/modified-double-elimination-8-a';
import { modifiedDoubleElimination10A } from '../templates/modified-double-elimination-10-a';
import type { Tournament } from '../domain/models';
import { champion } from '../core/engine';

const at = '2026-10-12T14:00:00.000Z';
function fixture(template = singleElimination8, mode: 'score' | 'winner' = 'winner', bo = 3, legacy = false) {
  const s = emptyWorkspace();
  s.participants = Array.from({ length: template.entrantCount }, (_, i) => ({ id: `p${i}`, name: `测试${i}`, attributes: {}, extensions: {} }));
  s.registration = s.participants.map(p => p.id);
  return createRegisteredTournament(s, 'strength-test', '实力测试', at, legacy ? undefined : { ...structuredClone(defaultSeriesConfig), defaultBestOf: bo }, template, legacy ? 'score' : mode).tournaments[0]!;
}
function strength(event: Tournament, a = 1900, b = 1500) {
  const config = defaultSimulationConfig(event); config.mode = 'strength';
  const pair = event.matches[0]!.entryIds; config.ratings[pair[0]!] = a; config.ratings[pair[1]!] = b;
  return configureSimulation(event, config, at);
}
function archive(event: Tournament) {
  const s = emptyWorkspace(); s.tournaments = [event]; s.activeTournamentId = event.id;
  return parseBackup(exportBackup(s)).tournaments[0]!;
}
describe('numeric strength probability', () => {
  it('equal, complementary, monotonic and bounded even at extremes', () => {
    for (let a = 0; a <= 3000; a += 100) {
      expect(strengthProbability(a, a)).toBe(0.5);
      for (let b = 0; b <= 3000; b += 100) {
        const p = strengthProbability(a, b); expect(p).toBeGreaterThan(0); expect(p).toBeLessThan(1);
        expect(p + strengthProbability(b, a)).toBeCloseTo(1, 14);
        if (a < 3000) expect(strengthProbability(a + 1, b)).toBeGreaterThan(p);
      }
    }
    expect(strengthProbability(1900, 1500)).toBeCloseTo(10 / 11);
  });
  it.each(['', ' ', 'NaN', 'Infinity', '-1', '3001', 'abc'])('rejects invalid input %s', raw => {
    expect(() => parseRating(raw)).toThrow();
  });
  it('accepts finite decimal ratings but rejects incomplete/unknown config', () => {
    expect(parseRating('1500.5')).toBe(1500.5);
    const event = fixture(), config = defaultSimulationConfig(event);
    delete config.ratings[event.entries[0]!.id]; expect(() => validateSimulationConfig(config, event.entries.map(e => e.id))).toThrow();
    expect(() => strengthProbability(NaN, 0)).toThrow(); expect(() => strengthProbability(Infinity, 0)).toThrow();
    expect(() => configureSimulation(event, { ...defaultSimulationConfig(event), version: 99 } as never)).toThrow();
  });
});
describe('strength uses existing series, transactions and archives', () => {
  for (const mode of ['score', 'winner'] as const) it.each([1, 3, 5])(`${mode} BO%s uses odds each game and permits upsets`, bo => {
    const event = strength(fixture(singleElimination8, mode, bo));
    for (const roll of [0.8, 0.99]) {
      const done = prepareSimulation(event, 'M1', false, () => roll, at).next;
      const result = done.matches[0]!.result!;
      expect(result.decision).toMatchObject({ winnerEntryId: event.matches[0]!.entryIds[roll < 10 / 11 ? 0 : 1] });
      expect(seriesPayload(result).games).toHaveLength((bo + 1) / 2);
      expect(done.simulation!.history.at(-1)!.draws).toHaveLength((bo + 1) / 2);
      expect(done.simulation!.history.at(-1)!.draws![0]).toMatchObject({ mode: 'strength', algorithm: 'elo-400-v1', ratings: [1900, 1500], probability: 10 / 11 });
      expect(archive(done)).toEqual(done);
      const undo = undoSimulation(archive(done), at);
      expect(simulationSnapshot(undo)).toBe(simulationSnapshot(event)); expect(archive(undo)).toEqual(undo);
    }
  });
  it('BO5 at 1:1 keeps both manual games unchanged after rating changes', () => {
    let event = strength(fixture(singleElimination8, 'winner', 5));
    for (const side of [0, 1]) {
      const m = event.matches[0]!;
      event = prepareSeriesChange(event, m.id, { kind: 'record-winner', winnerEntryId: m.entryIds[side]!, expectedMatchRevision: m.result?.revision ?? 0 }, { at, actor: '裁判', reason: '已完成小局' }).next;
    }
    const prior = structuredClone(seriesPayload(event.matches[0]!.result!).games);
    const changed = strength(event, 0, 3000);
    expect(changed.matches).toEqual(event.matches); expect(changed.history).toEqual(event.history);
    const simulated = prepareSimulation(changed, 'M1', false, () => 0.1, at).next;
    expect(seriesPayload(simulated.matches[0]!.result!).games.slice(0, 2)).toEqual(prior);
    expect(simulated.simulation!.history.at(-1)!.draws!.map(d => d.gameIndex)).toEqual([3, 4]);
    expect(simulated.simulation!.history.at(-1)!.draws!.every(d => d.ratings[0] === 0 && d.ratings[1] === 3000)).toBe(true);
    const redo = prepareSimulation(simulated, 'M1', true, () => 0.9, at).next;
    expect(seriesPayload(redo.matches[0]!.result!).games.slice(0, 2)).toEqual(prior);
    expect(archive(redo)).toEqual(redo);
  });
  it('settings invalidate prior previews/undo while preserving all results and old audit odds', () => {
    const event = strength(fixture());
    const preview = prepareSimulation(event, 'M1', false, () => 0.1, at);
    const changed = strength(event, 1700, 1600);
    expect(() => commitSeriesPreview(changed, JSON.stringify(event), preview.next)).toThrow('变化');
    const after = strength(preview.next, 1200, 2200);
    expect(canUndoSimulation(after)).toBe(false); expect(() => undoSimulation(after)).toThrow();
    expect(after.matches).toEqual(preview.next.matches); expect(after.simulation).toEqual(preview.next.simulation);
    expect(archive(after)).toEqual(after);
    const next = prepareSimulation(after, 'M2', false, () => 0.1, at).next;
    expect(canUndoSimulation(next)).toBe(true); expect(archive(undoSimulation(next, at)).matches).toEqual(after.matches);
  });
  it('manual correction of a simulated game preserves original draw evidence and remains loadable', () => {
    const event = strength(fixture(singleElimination8, 'winner', 1));
    const done = prepareSimulation(event, 'all', false, () => 0.1, at).next;
    const game = seriesPayload(done.matches[0]!.result!).games[0]!;
    const changed = prepareSeriesChange(done, 'M1', { kind: 'select-winner', index: 1, expectedRevision: game.revision, winnerEntryId: done.matches[0]!.entryIds[1]! }, { at, actor: '裁判', reason: '人工修订' }).next;
    expect(archive(changed)).toEqual(changed);
    expect(changed.simulation).toEqual(done.simulation);
    expect(changed.history.at(-1)!.clearedResults.length).toBeGreaterThan(0);
  });
  for (const template of [singleElimination8, modifiedDoubleElimination8A, modifiedDoubleElimination10A]) {
    it(`${template.id} completes strength event and restores batch undo`, () => {
      const event = strength(fixture(template));
      const done = prepareSimulation(event, 'all', false, () => 0.8, at).next;
      expect(done.status).toBe('completed'); expect(champion(done)).toBeDefined();
      expect(archive(done)).toEqual(done); expect(archive(undoSimulation(done, at)).matches).toEqual(event.matches);
    });
  }
  it('random remains 50/50 regardless of ratings; old saves remain version one', () => {
    const old = fixture(), upgraded = strength(old, 3000, 0);
    const config = { ...upgraded.simulationConfig!, mode: 'random' as const };
    const random = configureSimulation(upgraded, config, at);
    const done = prepareSimulation(random, 'M1', false, () => 0.8, at).next;
    expect(done.matches[0]!.result!.decision).toMatchObject({ winnerEntryId: random.matches[0]!.entryIds[1] });
    expect(done.simulation!.history.at(-1)!.draws![0]).toMatchObject({ probability: 0.5, algorithm: 'equal-v1' });
    expect(archive(old).schemaVersion).toBe(1); expect(archive(old).simulationConfig).toBeUndefined();
  });
  it('supports legacy score events and rejects corrupted versions, ratings and draw audits', () => {
    const done = prepareSimulation(strength(fixture(singleElimination8, 'score', 1, true)), 'all', false, () => 0.2, at).next;
    expect(archive(done)).toEqual(done); expect(archive(undoSimulation(done, at)).matches.every(m => !m.result)).toBe(true);
    const workspace = { ...emptyWorkspace(), tournaments: [done], activeTournamentId: done.id };
    expect(JSON.parse(exportBackup(workspace)).formatVersion).toBe(3);
    for (const mutate of [
      (t: Tournament) => { t.schemaVersion = 1; },
      (t: Tournament) => { delete t.simulationConfig; },
      (t: Tournament) => { t.simulationConfig!.ratings[t.entries[0]!.id] = -1; },
      (t: Tournament) => { t.simulation!.history[0]!.draws![0]!.probability = 0.5; },
      (t: Tournament) => { t.simulation!.history[0]!.draws![0]!.algorithm = 'unknown' as never; },
    ]) {
      const copy = structuredClone(workspace); mutate(copy.tournaments[0]!);
      expect(() => decodeWorkspace(JSON.stringify(copy))).toThrow();
    }
  });
});
