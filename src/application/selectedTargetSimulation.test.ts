import { expect, it } from 'vitest';
import { createRegisteredTournament } from './actions';
import { prepareSimulation, prepareSimulationToMatch, undoSimulation, simulationSnapshot } from './simulation';
import { emptyWorkspace, decodeWorkspace } from '../infrastructure/storage';
import { defaultSeriesConfig } from '../core/scorekeeping/config';
import { singleElimination8 } from '../templates/single-elimination-8';
import { modifiedDoubleElimination8A } from '../templates/modified-double-elimination-8-a';
import { drawRandom } from './playoffDraw';
import { swissFixture, act, at } from '../test/phase4Fixtures';
import { prepareSwissBatch, randomFirstRound } from './swissBatchSimulation';
import { replaySwissEvent } from './swissActions';
import { largeKnockoutTemplate } from '../templates/large-knockout';
import { configureSimulation } from './strengthSettings';
import { defaultSimulationConfig } from '../core/strength';

it.each(['random', 'strength', 'grade'] as const)('selected knockout target uses existing %s simulation, preserves manual/prior results and undoes as one batch', mode => {
  let state = emptyWorkspace();
  state.participants = Array.from({ length: 8 }, (_, i) => ({ id: 'p' + i, name: '队' + i, attributes: {}, extensions: {} }));
  state = createRegisteredTournament(state, 'target', '节点模拟', at, { ...defaultSeriesConfig, defaultBestOf: 3 }, singleElimination8, 'winner', { participantIds: state.participants.map(p => p.id) });
  let t = state.tournaments[0]!;
  t = configureSimulation(t, { ...defaultSimulationConfig(t), version: 2, mode, grades: Object.fromEntries(t.entries.map(e => [e.id, 'B' as const])) });
  t = prepareSimulation(t, 'M1', false, drawRandom(20), at).next;
  const raw = JSON.stringify(t), previous = t.matches[0]!.result;
  const plan = prepareSimulationToMatch(t, 'M5', drawRandom(30), at);
  expect(plan.next.matches.filter(m => m.status === 'completed').map(m => m.id)).toEqual(['M1', 'M2', 'M5']);
  expect(plan.next.matches[0]!.result).toEqual(previous);
  expect(plan.next.simulation!.history.at(-1)!.draws!.every(d => d.mode === mode)).toBe(true);
  expect(JSON.stringify(t)).toBe(raw);
  state.tournaments[0] = plan.next;
  const restored = decodeWorkspace(JSON.stringify(state)).tournaments[0]!;
  expect(simulationSnapshot(undoSimulation(restored, at))).toBe(simulationSnapshot(t));
  expect(() => prepareSimulationToMatch(restored, 'M5')).toThrow('完成');
});

it('double-elimination target retains the established cross-group execution order', () => {
  let state = emptyWorkspace();
  state.participants = Array.from({ length: 8 }, (_, i) => ({ id: 'p' + i, name: '队' + i, attributes: {}, extensions: {} }));
  state = createRegisteredTournament(state, 'double', '双败', at, defaultSeriesConfig, modifiedDoubleElimination8A, 'winner', { participantIds: state.participants.map(p => p.id) });
  const result = prepareSimulationToMatch(state.tournaments[0]!, 'W7', drawRandom(7), at).next;
  expect(result.matches.filter(m => m.status === 'completed').map(m => m.id)).toEqual(['W1','W2','W3','W4','W5','W6','L1','L2','L3','L4','W7']);
});

it('Swiss selected target preserves peers and keeps permanent redraw lock after batch undo and JSON restore', () => {
  const event = swissFixture(), raw = JSON.stringify(event);
  const result = prepareSwissBatch(event, { roundNumber: 1, matchId: 'R1M4' }, 42, 'selected', at);
  expect(result.matches).toBe(1); expect(result.draws).toBe(0);
  const current = replaySwissEvent(result.next).event.swiss.rounds[0]!;
  expect(current.matches.filter(m => m.result).map(m => m.matchId)).toEqual(['R1M4']);
  expect(JSON.stringify(event)).toBe(raw);
  const undo = act(JSON.parse(JSON.stringify(result.next)), { type: 'simulation-batch-undo', batchId: 'selected', at });
  expect(replaySwissEvent(undo).event.swiss.rounds[0]!.matches.every(m => !m.result)).toBe(true);
  expect(() => randomFirstRound(undo, 3, 'redraw', at)).toThrow('锁定');
  expect(() => prepareSwissBatch(result.next, { roundNumber: 1, matchId: 'R1M4' }, 1, 'again', at)).toThrow('完成');
  expect(() => prepareSwissBatch(event, { roundNumber: 2, matchId: 'R1M4' }, 1, 'bad', at)).toThrow('锁定');
  expect(() => prepareSwissBatch(event, { roundNumber: 1, matchId: 'missing' }, 1, 'bad', at)).toThrow('节点');
});

it.each(['32', '32-hybrid'] as const)('uses round order only for the selected round in %s', choice => {
  const workspace = emptyWorkspace();
  workspace.participants = Array.from({ length: 32 }, (_, i) => ({ id: 'p'+i, name: '队'+i, attributes: {}, extensions: {} }));
  const t = createRegisteredTournament(workspace, 'round-order', choice, at, defaultSeriesConfig,
    largeKnockoutTemplate(choice, 42), 'winner', { participantIds: workspace.participants.map(p=>p.id), ...(choice==='32-hybrid'?{drawSeed:42}:{}) }).tournaments[0]!;
  const completed = (target: string) => prepareSimulationToMatch(t,target,drawRandom(42),at).next.matches.filter(m=>m.status==='completed').map(m=>m.id);
  expect(completed('R32-3')).toEqual(['R32-1','R32-2','R32-3']);
  expect(completed('R16-2')).toEqual(['R32-1','R32-2','R32-3','R32-4','R16-1','R16-2']);
  expect(prepareSimulation(t,'R32-3',false,drawRandom(42),at).next.matches.filter(m=>m.status==='completed').map(m=>m.id)).toEqual(['R32-3']);
});
