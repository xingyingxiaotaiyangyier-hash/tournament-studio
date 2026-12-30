import { describe, expect, it } from 'vitest';
import { act, at, finishSwiss, swissFixture } from '../test/phase4Fixtures';
import { replaySwissEvent } from './swissActions';
import { swissRoundTournament } from './swissMatchAdapter';
import { matchupProbability, strengthProbability, type SimulationConfig } from '../core/strength';
import { parseMultiStageBackup, exportMultiStageBackup } from '../infrastructure/multiStageBackup';
import { emptyMultiStageWorkspace } from '../infrastructure/multiStageStorage';
import { defaultSeriesConfig } from '../core/scorekeeping/config';
import { champion } from '../core/engine';
import type { SwissEvent } from '../domain/swissEvent';

const restore = (e: SwissEvent) => parseMultiStageBackup(exportMultiStageBackup({ ...emptyMultiStageWorkspace(), version: e.version, events: [e], activeEventId: e.id })).events[0]!;
describe('shared multi-stage strength and legacy algorithms', () => {
  it.each(['random', 'strength', 'grade'] as const)('uses exact original %s probability and audit', mode => {
    let e = swissFixture(mode); const view = replaySwissEvent(e), t = swissRoundTournament(e, view, 1);
    const pair = view.event.swiss.rounds[0]!.matches[0]!.entryIds;
    const odds = matchupProbability(t, pair);
    expect(odds.probability).toBe(mode === 'random' ? .5 : mode === 'strength' ? strengthProbability(1900, 1500) : .9);
    e = act(e, { type: 'simulation', roundNumber: 1, matchId: 'R1M1', mode: 'next', seed: 42, at });
    const draw = swissRoundTournament(e, replaySwissEvent(e), 1).simulation!.history[0]!.draws![0]!;
    expect(draw).toMatchObject(odds); expect(draw.gameIndex).toBe(1);
    expect(replaySwissEvent(restore(e))).toEqual(replaySwissEvent(e));
  });
  it.each([1, 3, 5])('preserves BO%s manual input, strength changes, undo and cold restore', bo => {
    let e = swissFixture('strength', 'winner', bo, 7);
    e = act(e, { type: 'series', roundNumber: 1, matchId: 'R1M1', command: { kind: 'record-winner', winnerEntryId: e.entries[0]!.id, expectedMatchRevision: 0 }, operation: { actor: 'test', reason: '人工结果', at } });
    const old = replaySwissEvent(e).event.swiss.rounds[0]!.matches[0]!.result;
    const config = structuredClone(replaySwissEvent(e).simulationConfig!); config.mode = 'grade'; config.grades![e.entries[0]!.id] = 'C';
    e = act(e, { type: 'simulation-configure', config, at });
    expect(replaySwissEvent(e).event.swiss.rounds[0]!.matches[0]!.result).toEqual(old);
    if (bo > 1) {
      e = act(e, { type: 'simulation', roundNumber: 1, matchId: 'R1M1', mode: 'next', seed: 42, at });
      const t = swissRoundTournament(e, replaySwissEvent(e), 1);
      expect(t.simulation!.history.at(-1)!.draws![0]!.algorithm).toBe('grade-gap-v1');
      e = act(e, { type: 'simulation', roundNumber: 1, matchId: 'R1M1', mode: 'undo', seed: 42, at });
      expect(replaySwissEvent(e).event.swiss.rounds[0]!.matches[0]!.result!.payload.games).toEqual(old!.payload.games);
    }
    expect(replaySwissEvent(restore(e))).toEqual(replaySwissEvent(e));
    expect(replaySwissEvent(e).simulationConfig!.mode).toBe('grade');
  });
  it.each(['random', 'strength', 'grade'] as const)('completes both playoff formats with shared %s ratings and mixed BO', mode => {
    const swiss = finishSwiss(swissFixture(mode, mode === 'grade' ? 'score' : 'winner', 1, 3));
    for (const format of ['single-elimination-8', 'modified-double-elimination-8-a'] as const) {
      let e = act(swiss, { type: 'playoff-confirm', configuration: { format, drawMethod: 'swiss-seeded' }, seed: 42, seriesConfig: { ...defaultSeriesConfig, defaultBestOf: 3 }, at });
      let p = replaySwissEvent(e).event.playoffs;
      if (!('tournament' in p)) throw Error('fixture');
      const config = replaySwissEvent(e).simulationConfig!;
      expect(Object.keys(p.tournament.simulationConfig!.ratings)).toHaveLength(8);
      for (const entrant of p.tournament.entries) expect(p.tournament.simulationConfig!.ratings[entrant.id]).toBe(config.ratings[entrant.id]);
      for (const m of p.tournament.matches) e = act(e, { type: 'playoff-simulation', matchId: m.id, mode: 'match', seed: 140 + e.actions.length, at });
      p = replaySwissEvent(restore(e)).event.playoffs;
      if (!('tournament' in p)) throw Error('fixture');
      expect(champion(p.tournament)).toBeDefined();
      expect(p.tournament.simulation!.history.every(h => h.draws?.every(d => d.mode === mode))).toBe(true);
      expect(replaySwissEvent(e).event.swiss.rounds.flatMap(r => r.matches)).toHaveLength(33);
      expect(JSON.stringify(e).length).toBeLessThan(70000);
    }
  });
  it('defaults old events to random and upgrades without rewriting previous draws', () => {
    let e = swissFixture(); e.actions = e.actions.filter(a => a.type !== 'simulation-configure'); e.version = 2;
    e = act(e, { type: 'simulation', roundNumber: 1, matchId: 'R1M1', mode: 'next', seed: 42, at });
    const before = replaySwissEvent(e), old = swissRoundTournament(e, before, 1).simulation!.history;
    const c = replaySwissEvent(swissFixture('strength')).simulationConfig!;
    e = act(e, { type: 'simulation-configure', config: c, at });
    expect(e.version).toBe(3); expect(swissRoundTournament(e, replaySwissEvent(e), 1).simulation!.history).toEqual(old);
    expect(replaySwissEvent(restore(e))).toEqual(replaySwissEvent(e));
    expect(() => restore({ ...e, version: 2 })).toThrow();
  });
  it.each(['missing', 'bounds', 'nan', 'grade', 'unknown'] as const)('rejects invalid configuration: %s', issue => {
    const e = swissFixture(), c = structuredClone(replaySwissEvent(e).simulationConfig!) as SimulationConfig;
    if (issue === 'missing') delete c.ratings[e.entries[0]!.id];
    if (issue === 'bounds') c.ratings[e.entries[0]!.id] = 3001;
    if (issue === 'nan') c.ratings[e.entries[0]!.id] = NaN;
    if (issue === 'grade') Object.assign(c.grades!, { [e.entries[0]!.id]: 'X' });
    if (issue === 'unknown') Object.assign(c, { futureRule: true });
    expect(() => act(e, { type: 'simulation-configure', config: c, at })).toThrow();
  });
});
