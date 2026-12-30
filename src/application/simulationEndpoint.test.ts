import { describe, expect, it } from 'vitest';
import { prepareSwissBatch } from './swissBatchSimulation';
import { simulationEndpointMatches } from './simulationEndpoint';
import { replaySwissEvent } from './swissActions';
import { act, at, finishSwiss, swissFixture, legacyFixture } from '../test/phase4Fixtures';
import { modifiedDoubleElimination8A } from '../templates/modified-double-elimination-8-a';
import { exportUnifiedBackup, parseUnifiedBackup } from '../infrastructure/unifiedBackup';
import { emptyMultiStageWorkspace } from '../infrastructure/multiStageStorage';
import type { SwissEvent } from '../domain/swissEvent';

const completedSwiss = finishSwiss(swissFixture());
function fixture(format: 'single-elimination-8' | 'modified-double-elimination-8-a' = 'modified-double-elimination-8-a') {
  return act(completedSwiss, { type: 'playoff-confirm', configuration: { format, drawMethod: 'swiss-seeded' }, seed: 33, seriesConfig: { ...completedSwiss.seriesConfig, defaultBestOf: 3 }, at });
}
function tournament(e: SwissEvent) { const p = replaySwissEvent(e).event.playoffs; if (!('tournament' in p)) throw new Error('test'); return p.tournament; }
const plan = (e: SwissEvent, matchId: string) => prepareSwissBatch(e, { matchId }, 123, `to-${matchId}`, at);

describe('real-node simulation endpoints', () => {
  it.each(modifiedDoubleElimination8A.matches.map(m => m.id))('obeys existing execution locks and stops exactly at %s', id => {
    const e = fixture(), before = JSON.stringify(e), p = plan(e, id), t = tournament(p.next);
    const expected = modifiedDoubleElimination8A.matches.slice(0, modifiedDoubleElimination8A.matches.findIndex(m => m.id === id) + 1).map(m => m.id);
    expect(t.matches.filter(m => m.status === 'completed').map(m => m.id)).toEqual(expected);
    expect(p.action.actions.map(a => a.type === 'playoff-simulation' ? a.matchId : '')).toEqual(expected);
    expect(p.stop).toContain(id); expect(JSON.stringify(e)).toBe(before);
    expect(replaySwissEvent(JSON.parse(JSON.stringify(p.next)))).toEqual(replaySwissEvent(p.next));
  });
  it('single elimination simulates ancestors only, skipping unrelated ready matches', () => {
    const e = fixture('single-elimination-8'), p = plan(e, 'M6');
    expect(tournament(p.next).matches.filter(m => m.status === 'completed').map(m => m.id)).toEqual(['M3', 'M4', 'M6']);
    expect(tournament(p.next).matches.find(m => m.id === 'M1')!.result).toBeNull();
  });
  it('preserves prior results and partial manual games through simulation, undo and unified backup', () => {
    let e = plan(fixture(), 'W1').next;
    const m = tournament(e).matches.find(m => m.id === 'W2')!;
    e = act(e, { type: 'playoff-series', matchId: m.id, command: { kind: 'record-winner', winnerEntryId: m.entryIds[0]!, expectedMatchRevision: 0 }, operation: { actor: 'referee', reason: 'manual', at } });
    const before = tournament(e), p = plan(e, 'L3'), after = tournament(p.next);
    expect(p.action.actions.some(a => a.type === 'playoff-simulation' && a.matchId === 'W1')).toBe(false);
    expect(after.matches[0]).toEqual(before.matches[0]);
    expect(after.matches.find(m => m.id === 'W2')!.games[0]).toEqual(before.matches.find(m => m.id === 'W2')!.games[0]);
    const workspace = { ...emptyMultiStageWorkspace(), version: 4 as const, events: [p.next], activeEventId: e.id };
    const restored = parseUnifiedBackup(exportUnifiedBackup(legacyFixture(), workspace)).multiStage!.events[0]!;
    expect(restored).toEqual(p.next);
    const undone = act(restored, { type: 'simulation-batch-undo', batchId: p.action.id, at });
    expect(tournament(undone)).toEqual(before);
    const changed = act(p.next, { type: 'simulation-configure', config: replaySwissEvent(p.next).simulationConfig!, at });
    expect(() => act(changed, { type: 'simulation-batch-undo', batchId: p.action.id, at })).toThrow('不能安全');
  }, 15000);
  it('rejects missing configuration, unknown/completed nodes and stops at manual adjudication', () => {
    expect(() => plan(completedSwiss, 'W1')).toThrow('配置');
    expect(() => plan(fixture(), 'M99')).toThrow('节点');
    const e = plan(fixture(), 'W1').next;
    expect(() => plan(e, 'W1')).toThrow('已经完成');
    const scored = finishSwiss(swissFixture('random', 'score'));
    const scoredPlayoffs = act(scored, { type: 'playoff-confirm', configuration: { format: 'modified-double-elimination-8-a', drawMethod: 'random' }, seed: 33, seriesConfig: scored.seriesConfig, at });
    const tied = act(scoredPlayoffs, { type: 'playoff-series', matchId: 'W1', command: { kind: 'record', scores: [['50'], ['50']] }, operation: { actor: 'referee', reason: 'tie', at } });
    expect(() => plan(tied, 'L1')).toThrow('待裁定');
  });
  it('fails explicitly for missing dependency or dependency cycles, without modifying the tournament', () => {
    const t = structuredClone(tournament(fixture('single-elimination-8')));
    const m = t.template.matches.find(m => m.id === 'M5')!;
    m.sources = [{ kind: 'match-result', matchId: 'missing', outcome: 'winner' }, m.sources[1]];
    expect(() => simulationEndpointMatches(t, 'M5')).toThrow('缺少');
    m.sources = [{ kind: 'match-result', matchId: 'M5', outcome: 'winner' }, m.sources[1]];
    expect(() => simulationEndpointMatches(t, 'M5')).toThrow('循环');
  });
});
