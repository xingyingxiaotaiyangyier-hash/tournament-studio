import { describe, expect, it, vi } from 'vitest';
import * as pairing from '../core/swiss/pairing';
import { randomFirstRound, prepareSwissBatch } from './swissBatchSimulation';
import { act, at, swissFixture, finishSwiss, legacyFixture } from '../test/phase4Fixtures';
import { replaySwissEvent } from './swissActions';
import { swissRoundTournament } from './swissMatchAdapter';
import { emptyMultiStageWorkspace, persistMultiStage, decodeMultiStageWorkspace } from '../infrastructure/multiStageStorage';
import { exportUnifiedBackup, parseUnifiedBackup } from '../infrastructure/unifiedBackup';
import type { SwissEvent } from '../domain/swissEvent';
import { resolveBestOf } from '../core/scorekeeping/config';

const view = replaySwissEvent;
function batch(e: SwissEvent, target: Parameters<typeof prepareSwissBatch>[1], id = 'batch') { return prepareSwissBatch(e, target, 123, id, at); }
function undo(e: SwissEvent) { const last = e.actions.at(-1)!; if (last.type !== 'simulation-batch') throw new Error('test'); return act(e, { type: 'simulation-batch-undo', batchId: last.id, at }); }
describe('Swiss random first draw and bounded simulation batches', () => {
  it.each([1, 2, 3] as const)('upgrades version%s only on new batch use and preserves prior rules', version => {
    const e = swissFixture(); e.version = version;
    if (version < 3) e.actions = e.actions.filter(a => a.type !== 'simulation-configure');
    if (version === 1) delete e.swissBo;
    const raw = JSON.stringify(e), before = swissRoundTournament(e, view(e), 1);
    const next = batch(e, 'current').next;
    expect(next.version).toBe(4); expect(JSON.stringify(e)).toBe(raw);
    const after = swissRoundTournament(next, view(next), 1);
    expect(after.seriesConfig!.gameRule).toEqual(before.seriesConfig!.gameRule);
    for (const match of before.matches) expect(resolveBestOf(after.seriesConfig!, after.template, match.id)).toBe(resolveBestOf(before.seriesConfig!, before.template, match.id));
    expect(view(JSON.parse(JSON.stringify(next)))).toEqual(view(next));
  });
  it('repeated batches retain audit commands without nesting complete tournament snapshots', () => {
    let e = swissFixture();
    for (let i = 0; i < 4; i++) e = undo(batch(e, 'current', `cycle-${i}`).next);
    const raw = JSON.stringify(e);
    expect(e.actions.filter(a => a.type === 'simulation-batch')).toHaveLength(4);
    expect(e.actions.filter(a => a.type === 'simulation-batch-undo')).toHaveLength(4);
    expect(raw.length).toBeLessThan(25000); expect(raw).not.toContain('roundTournaments');
    expect(view(JSON.parse(raw))).toEqual(view(e));
  });
  it('random first round has exactly sixteen unique entries across 100 seeds and remains preview-only', () => {
    const e = swissFixture(), before = JSON.stringify(e);
    const variants = new Set();
    for (let seed = 0; seed < 100; seed++) {
      const draw = randomFirstRound(e, seed, `draw-${seed}`, at), ids = draw.proposal.pairings.flatMap(p => p.entryIds);
      expect(new Set(ids).size).toBe(16); expect([...ids].sort()).toEqual(e.entries.map(x => x.id).sort());
      variants.add(ids.join()); expect(view(act(e, draw)).event.swiss.rounds).toHaveLength(1);
    }
    expect(variants.size).toBeGreaterThan(90); expect(JSON.stringify(e)).toBe(before);
  });
  it('allows redraw before start, rejects it permanently after a single game and undo', () => {
    let e = swissFixture(); e = act(e, randomFirstRound(e, 6, 'new', at));
    const matchId = view(e).event.swiss.rounds[0]!.matches[0]!.matchId;
    e = act(e, { type: 'simulation', roundNumber: 1, matchId, mode: 'next', seed: 1, at });
    e = act(e, { type: 'simulation', roundNumber: 1, matchId, mode: 'undo', seed: 1, at });
    expect(() => randomFirstRound(e, 4, 'bad', at)).toThrow('锁定');
  });
  it.each(['random', 'strength', 'grade'] as const)('stops exactly at round3 with %s and derives next draws from actual results', mode => {
    const e = swissFixture(mode), plan = batch(e, 3);
    const stage = view(plan.next).event.swiss;
    expect(stage.rounds).toHaveLength(3); expect(stage.rounds[2]!.status).toBe('completed');
    expect(plan.draws).toBe(2); expect(plan.matches).toBe(24);
    for (const draw of stage.drawHistory.slice(1)) for (const pair of draw.pairings) {
      const a = draw.standings.find(r => r.entryId === pair.entryIds[0])!, b = draw.standings.find(r => r.entryId === pair.entryIds[1])!;
      expect([a.wins, a.losses]).toEqual([b.wins, b.losses]);
    }
    expect(view(JSON.parse(JSON.stringify(plan.next)))).toEqual(view(plan.next));
    expect(() => batch(plan.next, 2)).toThrow('早于');
    expect(() => batch(plan.next, 3)).toThrow('已经完成');
  });
  it('stops at current round, then can continue without rewriting completed games', () => {
    const first = batch(swissFixture(), 'current').next, before = view(first).event.swiss.rounds[0]!.matches;
    const next = batch(first, 2, 'two').next;
    expect(view(next).event.swiss.rounds).toHaveLength(2);
    expect(view(next).event.swiss.rounds[0]!.matches).toEqual(before);
  });
  it('stops before exceptional rematches rather than manufacturing consent', () => {
    const real = pairing.prepareSwissDraw;
    const spy = vi.spyOn(pairing, 'prepareSwissDraw').mockImplementation((...args) => ({ ...real(...args), minimumRematches: 1 }));
    try {
      const plan = batch(swissFixture(), 'swiss');
      expect(plan.matches).toBe(8); expect(plan.draws).toBe(0); expect(plan.stop).toContain('人工确认');
      expect(view(plan.next).event.swiss.rounds).toHaveLength(1);
    } finally { spy.mockRestore(); }
  });
  it('refuses unresolved manual scores without saving an empty batch', () => {
    let e = swissFixture('random', 'score');
    const scores = Array(e.seriesConfig.gameRule.id === 'mean-variance' ? 2 : 1).fill('50');
    e = act(e, { type: 'series', roundNumber: 1, matchId: 'R1M1', command: { kind: 'record', scores: [scores, scores] }, operation: { actor: 'referee', reason: 'tie', at } });
    const raw = JSON.stringify(e); expect(() => batch(e, 'swiss')).toThrow('待裁定'); expect(JSON.stringify(e)).toBe(raw);
  });
  it('one-click stops at missing playoff configuration and never chooses a format', () => {
    const plan = batch(swissFixture(), 'champion');
    expect(view(plan.next).event.swiss.status).toBe('completed'); expect(plan.matches).toBe(33);
    expect(view(plan.next).event.playoffs.status).toBe('unconfigured'); expect(plan.stop).toContain('配置');
    expect(() => batch(plan.next, 'champion')).toThrow('配置');
    expect(() => batch(swissFixture(), 'playoffs')).toThrow('未解锁');
  });
  it('Swiss-only target stops at configuration, and unconfirmed first round cannot be simulated', () => {
    const e = swissFixture(); expect(view(batch(e, 'swiss').next).event.playoffs.status).toBe('unconfigured');
    expect(() => batch({ ...e, actions: e.actions.filter(a => a.type !== 'draw') }, 'champion')).toThrow('第一轮');
    expect(() => batch(e, 0)).toThrow('无效');
  });
  it('undo restores prior manual partial games/config/history, retains redraw lock and removes only generated rounds', () => {
    let e = swissFixture('strength'); const match = swissRoundTournament(e, view(e), 1).matches[0]!;
    e = act(e, { type: 'series', roundNumber: 1, matchId: match.id, command: { kind: 'record-winner', winnerEntryId: match.entryIds[0]!, expectedMatchRevision: 0 }, operation: { actor: 'referee', reason: 'manual', at } });
    const before = view(e), next = batch(e, 3).next, restored = view(undo(next));
    expect(restored.event.swiss.rounds).toHaveLength(1);
    expect(restored.event.swiss.rounds[0]!.matches[0]!.result).toEqual(before.event.swiss.rounds[0]!.matches[0]!.result);
    expect(restored.history).toEqual(before.history); expect(restored.simulationConfig).toEqual(before.simulationConfig);
    expect(() => randomFirstRound(undo(next), 5, 'bad', at)).toThrow('锁定');
    expect(view(JSON.parse(JSON.stringify(undo(next))))).toEqual(restored);
    expect(batch(undo(next), 'current', 'again').matches).toBe(8);
  });
  it('undo of a previously untouched first round cannot unlock redraw and duplicate undo is rejected', () => {
    const e = batch(swissFixture(), 'current').next, reversed = undo(e);
    expect(view(reversed).event.swiss.rounds[0]!.matches.every(m => m.result === null)).toBe(true);
    expect(() => randomFirstRound(reversed, 1, 'bad', at)).toThrow('锁定');
    expect(() => act(reversed, { type: 'simulation-batch-undo', batchId: 'batch', at })).toThrow('不能安全');
  });
  it('subsequent configuration invalidates batch undo without downgrading version4', () => {
    const e = batch(swissFixture(), 'current').next;
    const changed = act(e, { type: 'simulation-configure', config: view(e).simulationConfig!, at });
    expect(changed.version).toBe(4);
    expect(() => act(changed, { type: 'simulation-batch-undo', batchId: 'batch', at })).toThrow('不能安全');
  });
  it.each(['single-elimination-8', 'modified-double-elimination-8-a'] as const)('finishes %s, undo preserves Swiss and locked playoff configuration', format => {
    const swiss = finishSwiss(swissFixture('grade'));
    const e = act(swiss, { type: 'playoff-confirm', configuration: { format, drawMethod: 'swiss-seeded' }, seed: 33, seriesConfig: swiss.seriesConfig, at });
    const plan = batch(e, 'playoffs'), ended = view(plan.next).event;
    expect(ended.playoffs.status).toBe('completed'); expect(plan.matches).toBe(format === 'single-elimination-8' ? 7 : 14);
    expect(view(undo(plan.next)).event).toEqual(view(e).event);
    expect(() => batch(plan.next, 'swiss')).toThrow('早于');
    expect(() => batch(plan.next, 'champion')).toThrow('已经完成');
  });
  it('version4 unified backup roundtrip and quota failure preserve data; older formats reject new actions', () => {
    const e = batch(swissFixture(), 'current').next;
    const s = { ...emptyMultiStageWorkspace(), version: 4 as const, events: [e], activeEventId: e.id };
    expect(parseUnifiedBackup(exportUnifiedBackup(legacyFixture(), s)).multiStage).toEqual(s);
    expect(decodeMultiStageWorkspace(JSON.stringify(s))).toEqual(s);
    expect(() => decodeMultiStageWorkspace(JSON.stringify({ ...s, version: 3 }))).toThrow('新版');
    let raw = JSON.stringify(emptyMultiStageWorkspace()); const before = raw;
    expect(() => persistMultiStage({ getItem: k => k.includes('import-transaction') ? null : raw, setItem: () => { throw new Error('quota'); } }, before, s)).toThrow(); expect(raw).toBe(before);
    expect(() => view({ ...e, version: 3 })).toThrow('版本4');
  });
  it('rejects nested batches, extra configuration, repeated IDs and operations past the target', () => {
    const e = swissFixture(), plan = batch(e, 'current');
    expect(() => act(e, { ...plan.action, target: 0 })).toThrow();
    expect(() => act(plan.next, plan.action)).toThrow('编号');
    const over = batch(e, 2).action;
    expect(() => act(e, { ...over, target: 1 })).toThrow('目标');
    const s = { ...emptyMultiStageWorkspace(), version: 4, events: [{ ...plan.next, actions: [...e.actions, { ...plan.action, actions: [plan.action] }] }], activeEventId: e.id };
    expect(() => decodeMultiStageWorkspace(JSON.stringify(s))).toThrow('嵌套');
  });
});
