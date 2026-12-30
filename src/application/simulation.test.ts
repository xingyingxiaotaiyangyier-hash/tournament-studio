import { describe, expect, it, vi } from 'vitest';
import type { Tournament } from '../domain/models';
import { createRegisteredTournament, prepareScore } from './actions';
import { canUndoSimulation, prepareSimulation, randomScores, simulationSnapshot, undoSimulation } from './simulation';
import { commitSeriesPreview, configureSeries, prepareSeriesChange, seriesPayload } from './seriesActions';
import { defaultSeriesConfig } from '../core/scorekeeping/config';
import { decodeWorkspace, emptyWorkspace, persistWorkspace } from '../infrastructure/storage';
import { modifiedDoubleElimination10A, doubleEliminationSeriesConfig } from '../templates/modified-double-elimination-10-a';
import { singleElimination8 } from '../templates/single-elimination-8';
import { champion, rebuildTournament } from '../core/engine';
import { evaluateGame } from '../core/scorekeeping/scoring';

const at = '2026-10-12T08:00:00.000Z';
const op = { actor: '裁判', reason: '人工比赛', at };
function fixture(mode: 'winner' | 'score' | 'legacy' = 'winner', bo = 3, ten = false) {
  const state = emptyWorkspace();
  state.participants = Array.from({ length: ten ? 10 : 8 }, (_, i) => ({ id: `p${i}`, name: `队伍${i}`, attributes: {}, extensions: {} }));
  state.registration = state.participants.map(item => item.id);
  return createRegisteredTournament(state, 'simulation-test', '模拟验收', at, mode === 'legacy' ? undefined : { ...structuredClone(defaultSeriesConfig), defaultBestOf: bo }, ten ? modifiedDoubleElimination10A : singleElimination8, mode === 'winner' ? mode : 'score').tournaments[0]!;
}
function manual(event: Tournament, id = 'M1', side = 0) {
  const match = event.matches.find(item => item.id === id)!;
  if (!event.seriesConfig) return prepareScore(event, id, side === 0 ? '2' : '1', side === 0 ? '1' : '2', at).next;
  return prepareSeriesChange(event, id, event.scoringMode === 'winner'
    ? { kind: 'record-winner', winnerEntryId: match.entryIds[side]!, expectedMatchRevision: match.result?.revision ?? 0 }
    : { kind: 'record', scores: [[side === 0 ? '80' : '20'], [side === 0 ? '20' : '80']] }, op).next;
}
function restore(event: Tournament) {
  const state = emptyWorkspace(); state.tournaments = [event]; state.activeTournamentId = event.id;
  return decodeWorkspace(JSON.stringify(state)).tournaments[0]!;
}
const run = (event: Tournament, scope = 'all', redo = false, random = () => 0.1) => prepareSimulation(event, scope, redo, random, at).next;

describe('random simulation transactions', () => {
  it('serializes snapshots without cloning transactions or mutating the input', () => {
    const event = run(fixture('winner', 3), 'M1');
    const raw = JSON.stringify(event);
    const expected = structuredClone(event); delete expected.simulation;
    const spy = vi.spyOn(globalThis, 'structuredClone');
    try {
      expect(simulationSnapshot(event)).toBe(JSON.stringify(expected));
      expect(spy).not.toHaveBeenCalled();
    } finally { spy.mockRestore(); }
    const next = run(event, 'M2');
    next.entries[0]!.displayName = 'changed';
    next.history[0]!.replacement.payload.left = 99;
    expect(JSON.stringify(event)).toBe(raw);
  });
  for (const mode of ['score', 'winner'] as const) {
    it.each([1, 3, 5])(`${mode} BO%s finishes only legal games with either side winning`, bo => {
      for (const value of [0, 0.49999, 0.5, 0.99999]) {
        const event = fixture(mode, bo);
        const next = run(event, 'M1', false, () => value);
        const match = next.matches[0]!;
        expect(match.status).toBe('completed');
        expect(seriesPayload(match.result!).games).toHaveLength(Math.floor(bo / 2) + 1);
        expect(match.result!.decision).toMatchObject({ winnerEntryId: match.entryIds[value < 0.5 ? 0 : 1] });
        expect(seriesPayload(match.result!).games.every(game => game.history[0]?.origin === 'simulation')).toBe(true);
        expect(restore(next)).toEqual(next);
        expect(simulationSnapshot(undoSimulation(next, at))).toBe(simulationSnapshot(event));
        expect(() => run(next, 'M1')).toThrow('已完成');
        expect(event.matches[0]!.result).toBeNull();
      }
    });
    it(`${mode} preserves partial manual games across simulate/resimulate/undo`, () => {
      const event = manual(fixture(mode, 5));
      const first = seriesPayload(event.matches[0]!.result!).games[0];
      const next = run(event, 'M1', false, () => 0.9);
      expect(seriesPayload(next.matches[0]!.result!).games[0]).toEqual(first);
      const redo = run(next, 'M1', true);
      expect(seriesPayload(redo.matches[0]!.result!).games[0]).toEqual(first);
      expect(redo.matches[0]!.result!.decision).not.toEqual(next.matches[0]!.result!.decision);
      expect(simulationSnapshot(undoSimulation(redo, at))).toBe(simulationSnapshot(next));
      expect(restore(redo)).toEqual(redo);
    });
    it(`${mode} runs complete ten-player A and reverses both downstream paths`, () => {
      let event = fixture(mode, 1, true);
      event.seriesConfig = structuredClone(doubleEliminationSeriesConfig);
      event = manual(event, 'M4');
      const next = run(event);
      expect(next.matches).toHaveLength(18);
      expect(next.status).toBe('completed');
      expect(champion(next)).toBeDefined();
      expect(next.matches[3]!.result).toEqual(event.matches[3]!.result);
      expect(next.simulation!.history).toHaveLength(1);
      const oldM3 = next.matches[2]!.result!.decision;
      const redo = run(next, 'M3', true, () => 0.9);
      expect(redo.matches[2]!.result!.decision).not.toEqual(oldM3);
      expect(redo.simulation!.history.at(-1)!.affectedMatchIds).toEqual(expect.arrayContaining(['M3', 'M7', 'M13', 'M18']));
      expect(redo.matches[3]!.result).toEqual(next.matches[3]!.result);
      expect(rebuildTournament(redo)).toEqual(redo);
      expect(restore(redo)).toEqual(redo);
      expect(simulationSnapshot(undoSimulation(restore(next), at))).toBe(simulationSnapshot(event));
      expect(restore(undoSimulation(redo, at))).toEqual(undoSimulation(redo, at));
    });
  }
  it('preserves old legacy scores, labels simulated results and restores old archives', () => {
    const event = manual(fixture('legacy'));
    expect(restore(event)).toEqual(event);
    const next = run(event);
    expect(next.status).toBe('completed');
    expect(next.matches[0]!.result).toEqual(event.matches[0]!.result);
    expect(next.matches[1]!.result!.origin).toBe('simulation');
    expect(restore(next)).toEqual(next);
    expect(simulationSnapshot(undoSimulation(next, at))).toBe(simulationSnapshot(event));
    expect(run(next, 'M2', true, () => 0.9).status).toBe('completed');
  });
  it('does not overwrite a pending manual tie and fails the batch atomically', () => {
    const event = prepareSeriesChange(fixture('score'), 'M2', { kind: 'record', scores: [['40'], ['40']] }, op).next;
    const before = JSON.stringify(event);
    expect(() => run(event)).toThrow('待裁定');
    expect(JSON.stringify(event)).toBe(before);
    expect(() => run(prepareScore(fixture('legacy'), 'M1', '1', '1', at).next)).toThrow('待裁定');
  });
  it('blocks changed opponents of manual downstream games without losing any data', () => {
    let event = fixture('winner', 1);
    event = run(event, 'M1'); event = run(event, 'M2');
    event = manual(event, 'M5');
    const before = JSON.stringify(event);
    expect(() => run(event, 'M1', true, () => 0.9)).toThrow('人工结果');
    expect(JSON.stringify(event)).toBe(before);
    // An unchanged participant route may safely retain the manually played match.
    const same = run(event, 'M1', true);
    expect(same.matches[4]!.result).toEqual(event.matches[4]!.result);
  });
  it('locks the prefix required by later manual games and changes only the random suffix', () => {
    let event = run(fixture('winner', 5), 'M1');
    const game = seriesPayload(event.matches[0]!.result!).games[1]!;
    event = prepareSeriesChange(event, 'M1', { kind: 'select-winner', index: 2, expectedRevision: game.revision, winnerEntryId: game.input.entryIds[0] }, op).next;
    const prefix = seriesPayload(event.matches[0]!.result!).games.slice(0, 2);
    const redo = run(event, 'M1', true, () => 0.9);
    expect(seriesPayload(redo.matches[0]!.result!).games.slice(0, 2)).toEqual(prefix);
    expect(restore(redo)).toEqual(redo);
  });
  it('undo cannot erase later manual actions; stale and duplicate commits are rejected', () => {
    const event = fixture();
    const next = run(event, 'M1');
    const modified = manual(next, 'M2');
    expect(canUndoSimulation(modified)).toBe(false);
    expect(() => undoSimulation(modified)).toThrow('已被修改');
    expect(() => commitSeriesPreview(next, JSON.stringify(event), next)).toThrow('已经变化');
    expect(commitSeriesPreview(event, JSON.stringify(event), next)).toEqual(next);
    const undo = undoSimulation(next, at);
    expect(canUndoSimulation(undo)).toBe(false);
    expect(() => undoSimulation(undo)).toThrow();
    const replay = run(undo, 'M1');
    expect(replay.matches[0]!.result!.revision).toBeGreaterThan(next.matches[0]!.result!.revision);
    expect(restore(replay)).toEqual(replay);
  });
  it('validates snapshots, provenance and archived results on load, and fails quota writes atomically', () => {
    const next = run(fixture(), 'M1');
    const corrupt = structuredClone(next);
    corrupt.simulation!.undo!.before = JSON.stringify({ ...JSON.parse(corrupt.simulation!.undo!.before), simulation: {} });
    expect(() => restore(corrupt)).toThrow();
    const corruptGame = structuredClone(next);
    seriesPayload(corruptGame.matches[0]!.result!).games[0]!.history[0]!.origin = 'bad' as 'manual';
    expect(() => restore(corruptGame)).toThrow();
    const state = emptyWorkspace(); state.tournaments = [next];
    let raw: string | null = null;
    expect(() => persistWorkspace({ getItem: (key?: string) => key === 'tournament-studio.import-transaction.v1' || key === 'tournament-studio.migration.v1' || key === 'tournament-studio.team-deletion.v1' ? null : raw, setItem: () => { throw new Error('QuotaExceededError'); } }, null, state)).toThrow('Quota');
    expect(raw).toBeNull();
    const undo = undoSimulation(next, at);
    const changedConfig = { ...undo.seriesConfig!, defaultBestOf: 5 };
    expect(() => configureSeries(undo, changedConfig)).toThrow('不能改变');
  });
  it('respects configurable range, precision, low-score wins and mean/variance rules', () => {
    for (const higherWins of [true, false]) for (const id of ['single-score', 'mean-variance'] as const) {
      const rule = { ...defaultSeriesConfig.gameRule, id, min: '-1.250', max: '0.750', decimalPlaces: 3, higherWins };
      for (const side of [0, 1]) {
        const scores = randomScores(rule, side, () => 0.999999);
        expect(evaluateGame({ id: 'g', seriesId: 'M1', index: 1, entryIds: ['a', 'b'], rule, scores })).toMatchObject({ winnerEntryId: side === 0 ? 'a' : 'b' });
      }
      const event = fixture('score', 3); event.seriesConfig!.gameRule = rule;
      expect(restore(run(event, 'M1')).matches[0]!.status).toBe('completed');
    }
    const event = fixture('score'); event.seriesConfig!.gameRule.max = '0';
    expect(() => run(event)).toThrow('只有一个值');
    for (const value of [1, -1, NaN]) expect(() => run(fixture(), 'M1', false, () => value)).toThrow('随机数');
    expect(() => run(fixture(), 'M5')).toThrow('尚未确定');
    expect(() => run(fixture(), 'missing')).toThrow('不存在');
  });
  it('supports BO7/BO9 through the shared aggregator and many varying complete outcomes', () => {
    for (const bo of [7, 9]) expect(run(fixture('winner', bo), 'M1').matches[0]!.status).toBe('completed');
    for (let seed = 1; seed <= 20; seed++) {
      let value = seed;
      const random = () => { value = (Math.imul(value, 1664525) + 1013904223) >>> 0; return value / 0x100000000; };
      const next = run(fixture(seed % 2 ? 'score' : 'winner', 3, true), 'all', false, random);
      expect(next.matches.every(match => match.status === 'completed' && match.entryIds[0] !== match.entryIds[1])).toBe(true);
      expect(restore(next)).toEqual(next);
    }
  });
});
