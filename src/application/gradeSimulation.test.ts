import { describe, expect, it } from 'vitest';
import { GRADES, gradeProbability } from '../core/grade';
import { defaultSimulationConfig, matchupProbability } from '../core/strength';
import { configureSimulation } from './strengthSettings';
import { createRegisteredTournament } from './actions';
import { prepareSimulation, undoSimulation, canUndoSimulation, simulationSnapshot } from './simulation';
import { prepareSeriesChange, seriesPayload, commitSeriesPreview } from './seriesActions';
import { defaultSeriesConfig } from '../core/scorekeeping/config';
import { emptyWorkspace } from '../infrastructure/storage';
import { exportBackup, parseBackup } from '../infrastructure/workspaceBackup';
import { singleElimination8 } from '../templates/single-elimination-8';
import { modifiedDoubleElimination8A } from '../templates/modified-double-elimination-8-a';
import { modifiedDoubleElimination10A } from '../templates/modified-double-elimination-10-a';
import type { Tournament, Pair } from '../domain/models';
const at = '2026-10-13T10:00:00.000Z';
function fixture(template = singleElimination8, mode: 'score' | 'winner' = 'winner', bo = 3) {
  const s = emptyWorkspace(); s.participants = Array.from({ length: template.entrantCount }, (_, i) => ({ id: `p${i}`, name: `队${i}`, attributes: {}, extensions: {} }));
  s.registration = s.participants.map(p => p.id);
  const event = createRegisteredTournament(s, 'grades', '等级测试', at, { ...structuredClone(defaultSeriesConfig), defaultBestOf: bo }, template, mode).tournaments[0]!;
  return configureSimulation(event, { ...defaultSimulationConfig(event), version: 2, mode: 'grade', grades: Object.fromEntries(event.entries.map(e => [e.id, e.id === event.matches[0]!.entryIds[0] ? 'S' : 'C'])) }, at);
}
function restore(event: Tournament) { return parseBackup(exportBackup({ ...emptyWorkspace(), tournaments: [event], activeTournamentId: event.id })).tournaments[0]!; }
describe('independent grade-gap-v1', () => {
  it('covers all 16 pairings with equal, complementary, monotonic and nonabsolute odds', () => {
    const expected = [[0.5, 0.65, 0.8, 0.9], [0.35, 0.5, 0.65, 0.8], [0.2, 0.35, 0.5, 0.65], [0.1, 0.2, 0.35, 0.5]];
    GRADES.forEach((a, i) => GRADES.forEach((b, j) => {
      expect(gradeProbability(a, b)).toBeCloseTo(expected[i]![j]!);
      expect(gradeProbability(a, b) + gradeProbability(b, a)).toBeCloseTo(1);
    }));
    expect(() => gradeProbability('D' as never, 'S')).toThrow();
  });
  it('requires complete valid grade configuration and mode/version, independently of numerical ratings', () => {
    const event = fixture(), cfg = structuredClone(event.simulationConfig!);
    delete cfg.grades![event.entries[0]!.id]; expect(() => configureSimulation(event, cfg)).toThrow();
    expect(() => configureSimulation(event, { ...event.simulationConfig!, version: 1 })).toThrow();
    const pair = event.matches[0]!.entryIds as Pair<string>;
    expect(matchupProbability(event, pair).probability).toBe(0.9);
    const changed = configureSimulation(event, { ...event.simulationConfig!, ratings: Object.fromEntries(event.entries.map(e => [e.id, e.id === pair[0] ? 0 : 3000])) }, at);
    expect(matchupProbability(changed, pair).probability).toBe(0.9);
    expect(matchupProbability(configureSimulation(changed, { ...changed.simulationConfig!, mode: 'random' }, at), pair).probability).toBe(0.5);
    expect(matchupProbability(configureSimulation(changed, { ...changed.simulationConfig!, mode: 'strength' }, at), pair).probability).toBeLessThan(0.001);
  });
  for (const mode of ['score', 'winner'] as const) it.each([1, 3, 5])(`${mode} BO%s per-game draws, upset and restored undo`, bo => {
    const event = fixture(singleElimination8, mode, bo);
    for (const roll of [0.1, 0.95]) {
      const done = prepareSimulation(event, 'M1', false, () => roll, at).next;
      expect(done.matches[0]!.result!.decision).toMatchObject({ winnerEntryId: event.matches[0]!.entryIds[roll < 0.9 ? 0 : 1] });
      const draws = done.simulation!.history.at(-1)!.draws!; expect(draws).toHaveLength((bo + 1) / 2);
      expect(draws.every(d => d.algorithm === 'grade-gap-v1' && d.grades?.join('/') === 'S/C' && d.probability === 0.9)).toBe(true);
      expect(restore(done)).toEqual(done); expect(simulationSnapshot(undoSimulation(restore(done), at))).toBe(simulationSnapshot(event));
    }
  });
  it('mid-BO5 grade change preserves first two games, invalidates stale preview and prior undo', () => {
    let event = fixture(singleElimination8, 'winner', 5);
    for (const side of [0, 1]) event = prepareSeriesChange(event, 'M1', { kind: 'record-winner', winnerEntryId: event.matches[0]!.entryIds[side]!, expectedMatchRevision: event.matches[0]!.result?.revision ?? 0 }, { at, actor: '裁判', reason: '人工局' }).next;
    const before = seriesPayload(event.matches[0]!.result!).games;
    const preview = prepareSimulation(event, 'M1', false, () => 0.1, at);
    const config = structuredClone(event.simulationConfig!); config.grades![event.matches[0]!.entryIds[0]!] = 'C'; config.grades![event.matches[0]!.entryIds[1]!] = 'S';
    const changed = configureSimulation(event, config, at);
    expect(() => commitSeriesPreview(changed, JSON.stringify(event), preview.next)).toThrow();
    const done = prepareSimulation(changed, 'M1', false, () => 0.5, at).next;
    expect(seriesPayload(done.matches[0]!.result!).games.slice(0, 2)).toEqual(before);
    expect(done.simulation!.history.at(-1)!.draws!.map(d => d.gameIndex)).toEqual([3, 4]);
    expect(canUndoSimulation(configureSimulation(done, { ...config, mode: 'random' }, at))).toBe(false);
    expect(restore(prepareSimulation(done, 'M1', true, () => 0.95, at).next).history.length).toBeGreaterThan(done.history.length);
  });
  it.each([singleElimination8, modifiedDoubleElimination8A, modifiedDoubleElimination10A])('$id complete grade simulation and malformed audit rejection', template => {
    const done = prepareSimulation(fixture(template), 'all', false, () => 0.5, at).next;
    expect(restore(done).status).toBe('completed');
    const broken = structuredClone(done); broken.simulation!.history[0]!.draws![0]!.grades = ['D', 'S'] as never;
    expect(() => restore(broken)).toThrow();
  });
});
