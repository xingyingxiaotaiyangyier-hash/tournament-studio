import { describe, expect, it } from 'vitest';
import { createSwissEvent, appendSwissAction, replaySwissEvent } from './swissActions';
import { prepareSwissBatch, randomFirstRound } from './swissBatchSimulation';
import { defaultSeriesConfig } from '../core/scorekeeping/config';
import { calculateSwissStandings } from '../core/swiss/standings';
import { prepareSwissDraw } from '../core/swiss/pairing';
import { swissMatchBo } from './swissBo';
import { at, people, legacyFixture } from '../test/phase4Fixtures';
import type { SwissEvent, SwissEventAction } from '../domain/swissEvent';
import { decodeMultiStageWorkspace, emptyMultiStageWorkspace } from '../infrastructure/multiStageStorage';
import { exportUnifiedBackup, parseUnifiedBackup } from '../infrastructure/unifiedBackup';
import { champion } from '../core/engine';
import { defaultSimulationConfig, matchupProbability } from '../core/strength';
import { swissRoundTournament } from './swissMatchAdapter';
import { seriesPayload } from './seriesActions';
import { preparePlayoffs } from './playoffDraw';
import { multiStageStatus } from '../domain/multiStage';
import { championshipResult } from '../components/championshipResult';

const view = replaySwissEvent;
const act = (e: SwissEvent, a: SwissEventAction) => appendSwissAction(e, e.actions.length, a);
function fixture(size: 8 | 16, bo = 1) {
  const e = createSwissEvent(`test-${size}`, 'V08', people.slice(0, size), 'winner', { ...defaultSeriesConfig, defaultBestOf: bo }, at, { normal: bo, decisive: bo }, size);
  return act(e, randomFirstRound(e, 12, 'first', at));
}
const batch = (e: SwissEvent, target: 'current' | 'swiss' | 'champion', id = 'batch') => prepareSwissBatch(e, target, 123, id, at).next;
function change(e: SwissEvent): Extract<SwissEventAction, { type: 'history-change' }> {
  const m = view(e).event.swiss.rounds[0]!.matches[0]!;
  return { type: 'history-change', id: 'revision-1', roundNumber: 1, matchId: m.matchId, seed: 45,
    command: { kind: 'select-winner', index: 1, expectedRevision: 1, winnerEntryId: m.entryIds.find(id => id !== (m.result!.decision.status === 'decided' ? m.result!.decision.winnerEntryId : ''))! },
    operation: { actor: 'test', reason: '历史纠正', at } };
}

describe('V0.8 Swiss profiles and history recalculation', () => {
  it('offers four-player random playoffs only, keeps previews pure and locks confirmation', () => {
    const e = batch(fixture(8), 'swiss'), v = view(e), baseline = JSON.stringify(e);
    expect(multiStageStatus(v.event)).toBe('playoffs-configuration');
    const config = { ...defaultSeriesConfig, defaultBestOf: 1 };
    const configuration = { format: 'single-elimination-4' as const, drawMethod: 'random' as const };
    const variants = new Set<string>();
    for (let seed = 1; seed <= 32; seed++) {
      const candidate = preparePlayoffs(e, v, configuration, seed, config, at);
      const first = candidate.tournament.matches.slice(0, 2);
      expect(new Set(first.flatMap(m => m.entryIds)).size).toBe(4);
      expect(candidate.tournament.matches[2]!.sources).toEqual([
        { kind: 'match-result', matchId: 'M1', outcome: 'winner' },
        { kind: 'match-result', matchId: 'M2', outcome: 'winner' },
      ]);
      variants.add(JSON.stringify(first.map(m => m.entryIds)));
    }
    expect(variants.size).toBeGreaterThan(1);
    expect(JSON.stringify(e)).toBe(baseline);
    expect(() => preparePlayoffs(e, v, { ...configuration, drawMethod: 'swiss-seeded' }, 1, config, at)).toThrow('四强');
    expect(() => preparePlayoffs(e, v, { ...configuration, format: 'single-elimination-8' }, 1, config, at)).toThrow('规模');
    const confirm = { type: 'playoff-confirm' as const, configuration, seed: 1, seriesConfig: config, at };
    const locked = act(e, confirm);
    expect(() => act(locked, confirm)).toThrow('锁定');
    expect(view(JSON.parse(JSON.stringify(locked)))).toEqual(view(locked));
  });

  it.each(['winner', 'score'] as const)('runs all eight four-player outcomes with %s input through the original engine', scoringMode => {
    let e = createSwissEvent('four', '四强', people.slice(0, 8), scoringMode, { ...defaultSeriesConfig, defaultBestOf: 1 }, at, { normal: 1, decisive: 1 }, 8);
    e = batch(act(e, randomFirstRound(e, 12, 'first', at)), 'swiss');
    const locked = act(e, { type: 'playoff-confirm', configuration: { format: 'single-elimination-4', drawMethod: 'random' }, seed: 2, seriesConfig: { ...defaultSeriesConfig, defaultBestOf: 1 }, at });
    for (let mask = 0; mask < 8; mask++) {
      let working = locked;
      for (let index = 0; index < 3; index++) {
        const p = view(working).event.playoffs; if (!('tournament' in p)) throw Error('missing playoffs');
        const m = p.tournament.matches[index]!, side = (mask >> index) & 1;
        expect(m.status).toBe('ready');
        expect(m.entryIds[0]).not.toBe(m.entryIds[1]);
        working = act(working, { type: 'playoff-series', matchId: m.id, command: scoringMode === 'winner'
          ? { kind: 'record-winner', winnerEntryId: m.entryIds[side]!, expectedMatchRevision: 0 }
          : { kind: 'record', scores: side ? [['0'], ['100']] : [['100'], ['0']] }, operation: { actor: 'test', reason: '人工四强赛果', at } });
      }
      const p = view(working).event.playoffs; if (!('tournament' in p)) throw Error('missing playoffs');
      expect(champion(p.tournament)?.id).toBe(p.tournament.matches[2]!.entryIds[(mask >> 2) & 1]);
      expect(championshipResult(p.tournament)).toContain('1:0');
      expect(multiStageStatus(view(working).event)).toBe('completed');
    }
  });

  it.each([1, 3, 5])('simulates four-player BO%s, preserves manual games, undoes, restores and recalculates', bo => {
    let e = batch(fixture(8), 'swiss');
    const config = { ...defaultSimulationConfig(e), mode: bo === 1 ? 'random' as const : bo === 3 ? 'strength' as const : 'grade' as const, version: 2 as const, grades: Object.fromEntries(e.entries.map(p => [p.id, 'A' as const])) };
    e = act(e, { type: 'simulation-configure', config, at });
    e = act(e, { type: 'playoff-confirm', configuration: { format: 'single-elimination-4', drawMethod: 'random' }, seed: 3, seriesConfig: { ...defaultSeriesConfig, defaultBestOf: bo }, at });
    const p = view(e).event.playoffs; if (!('tournament' in p)) throw Error('missing playoffs');
    e = act(e, { type: 'playoff-series', matchId: 'M1', command: { kind: 'record-winner', winnerEntryId: p.tournament.matches[0]!.entryIds[0]!, expectedMatchRevision: 0 }, operation: { actor: 'test', reason: '模拟前人工小局', at } });
    const before = view(e), completed = batch(e, 'champion', 'finals');
    expect(view(completed).event.playoffs.status).toBe('completed');
    expect(view(act(JSON.parse(JSON.stringify(completed)), { type: 'simulation-batch-undo', batchId: 'finals', at }))).toEqual(before);
    const revised = act(completed, change(completed)), v = view(revised);
    expect(v.event.playoffs.status).toBe('completed');
    if (!('tournament' in v.event.playoffs)) throw Error('missing playoffs');
    const qualified = calculateSwissStandings(v.event.swiss.entries, v.event.swiss.rounds, v.event.swiss.rules).filter(r => r.status === 'qualified').map(r => r.entryId).sort();
    expect(v.event.playoffs.tournament.entries.map(p => p.id).sort()).toEqual(qualified);
    expect(view(act(JSON.parse(JSON.stringify(revised)), { type: 'history-change-undo', id: 'revision-1', at }))).toEqual(view(completed));
    const workspace = { ...emptyMultiStageWorkspace(), version: 5 as const, events: [revised], activeEventId: revised.id };
    expect(parseUnifiedBackup(exportUnifiedBackup(legacyFixture(), workspace)).multiStage).toEqual(workspace);
  });
  it.each([8, 16] as const)('completes and restores %s entries with correct rounds and qualifiers', size => {
    const e = batch(fixture(size), 'swiss'), v = view(e), s = v.event.swiss;
    expect(s.rounds).toHaveLength(size === 8 ? 3 : 5);
    expect(s.rounds.flatMap(r => r.matches)).toHaveLength(size === 8 ? 10 : 33);
    const rows = calculateSwissStandings(s.entries, s.rounds, s.rules);
    expect(rows.filter(r => r.status === 'qualified')).toHaveLength(size / 2);
    expect(rows.filter(r => r.status === 'eliminated')).toHaveLength(size / 2);
    const workspace = { ...emptyMultiStageWorkspace(), version: 5 as const, events: [e], activeEventId: e.id };
    expect(decodeMultiStageWorkspace(JSON.stringify(workspace))).toEqual(workspace);
    expect(parseUnifiedBackup(exportUnifiedBackup(legacyFixture(), workspace)).multiStage).toEqual(workspace);
    expect(() => decodeMultiStageWorkspace(JSON.stringify({ ...workspace, version: 4 }))).toThrow('新版');
    expect(view(JSON.parse(JSON.stringify(e)))).toEqual(v);
  });

  it('uses 1-win/1-loss as the 8-entry decisive threshold and supports BO3/5', () => {
    let e = fixture(8, 3); e.swissBo!.decisive = 5;
    expect(swissMatchBo(e, view(e), 1, view(e).event.swiss.rounds[0]!.matches[0]!.matchId)).toEqual({ decisive: false, bestOf: 3 });
    e = batch(e, 'current'); const s = view(e).event.swiss;
    e = act(e, { type: 'draw', proposal: prepareSwissDraw(s, 2, 'r2', at, 1).proposal });
    expect(swissMatchBo(e, view(e), 2, view(e).event.swiss.rounds[1]!.matches[0]!.matchId)).toEqual({ decisive: true, bestOf: 5 });
    expect(view(batch(e, 'swiss', 'rest')).event.swiss.status).toBe('completed');
  });

  it('accepts explicit manual rematches/cross-records but rejects duplicates and locked redraws', () => {
    const e = batch(fixture(8), 'current'), s = view(e).event.swiss;
    const proposal = { id: 'manual-r2', roundNumber: 2, baseRevision: s.revision, createdAt: at, method: 'manual' as const,
      pairings: s.rounds[0]!.matches.map((m, i) => ({ matchId: `manual-${i}`, entryIds: m.entryIds })) };
    const action = { type: 'manual-draw' as const, proposal, actor: 'test', reason: '复刻真实比赛，确认跨战绩与重复交手' };
    const paired = act(e, action);
    expect(view(paired).event.swiss.rounds[1]!.matches.map(m => m.entryIds)).toEqual(proposal.pairings.map(p => p.entryIds));
    expect(view(batch(paired, 'swiss', 'rest')).event.swiss.status).toBe('completed');
    const bad = structuredClone(action); bad.proposal.pairings[0]!.entryIds = [proposal.pairings[0]!.entryIds[0], proposal.pairings[0]!.entryIds[0]];
    expect(() => act(e, bad)).toThrow('重复');
    const finished = batch(paired, 'current', 'played');
    const reversed = act(finished, { type: 'simulation-batch-undo', batchId: 'played', at });
    expect(() => act(reversed, { ...action, proposal: { ...proposal, id: 'redraw', baseRevision: view(reversed).event.swiss.revision } })).toThrow('不可重抽');
  });

  it.each(['single-elimination-8', 'modified-double-elimination-8-a'] as const)('recalculates from round1 through %s and supports safe undo', format => {
    let e = batch(fixture(16), 'swiss');
    e = act(e, { type: 'playoff-confirm', configuration: { format, drawMethod: 'random' }, seed: 4, seriesConfig: { ...defaultSeriesConfig, defaultBestOf: 1 }, at });
    e = batch(e, 'champion', 'finals');
    const before = JSON.stringify(e), oldView = view(e), next = act(e, change(e)), v = view(next);
    expect(v.event.swiss.status).toBe('completed');
    expect(v.event.swiss.rounds.flatMap(r => r.matches)).toHaveLength(33);
    expect(v.recalculation?.playoffsReset).toBe(true);
    if (!('tournament' in v.event.playoffs)) throw new Error('playoffs');
    expect(champion(v.event.playoffs.tournament)).toBeDefined();
    const qualified = calculateSwissStandings(v.event.swiss.entries, v.event.swiss.rounds, v.event.swiss.rules).filter(r => r.status === 'qualified').map(r => r.entryId).sort();
    expect(v.event.playoffs.tournament.entries.map(p => p.id).sort()).toEqual(qualified);
    expect(view(JSON.parse(JSON.stringify(next)))).toEqual(v);
    expect(JSON.stringify(e)).toBe(before);
    expect(view(act(next, { type: 'history-change-undo', id: 'revision-1', at }))).toEqual(oldView);
    const changed = act(next, { type: 'simulation-configure', config: v.simulationConfig ?? { version: 1, mode: 'random', ratings: Object.fromEntries(e.entries.map(p => [p.id, 1500])) }, at });
    expect(() => act(changed, { type: 'history-change-undo', id: 'revision-1', at })).toThrow('不能安全');
  });

  it('retains valid manual pairs and repairs invalid manual seats after history changes', () => {
    let e = batch(fixture(16), 'current');
    for (let n = 2; n <= 3; n++) {
      const p = prepareSwissDraw(view(e).event.swiss, n, `manual-${n}`, at, n).proposal;
      delete p.algorithm; p.method = 'manual';
      e = act(e, { type: 'manual-draw', proposal: p, actor: 'test', reason: '指定对手' });
      e = batch(e, 'current', `round-${n}`);
    }
    e = batch(e, 'swiss', 'rest');
    const v = view(act(e, change(e)));
    expect(v.recalculation!.retainedManualPairs).toBeGreaterThan(0);
    expect(v.recalculation!.invalidatedManualPairs).toBeGreaterThan(0);
    expect(v.event.swiss.status).toBe('completed');
    for (const r of v.event.swiss.rounds) expect(new Set(r.matches.flatMap(m => [...m.entryIds])).size).toBe(r.matches.length * 2);
  });

  it.each(['random', 'strength', 'grade'] as const)('recomputes using current %s settings and retains the journal across repeated cold undo', mode => {
    let e = batch(fixture(8), 'swiss');
    const config = { ...defaultSimulationConfig(e), version: 2 as const, mode, grades: Object.fromEntries(e.entries.map((p, i) => [p.id, i % 2 ? 'C' as const : 'S' as const])) };
    e.entries.forEach((p, i) => { config.ratings[p.id] = i % 2 ? 1300 : 1900; });
    e = act(e, { type: 'simulation-configure', config, at });
    const original = view(e);
    for (let i = 0; i < 3; i++) {
      const id = `revision-${i}`;
      e = act(e, { ...change(e), id });
      const v = view(e);
      const t = swissRoundTournament(e, v, 3);
      for (const draw of t.simulation!.history.flatMap(h => h.draws ?? [])) {
        expect(draw).toMatchObject(matchupProbability(t, draw.entryIds));
        expect(draw.mode).toBe(mode);
      }
      e = JSON.parse(JSON.stringify(e));
      e = act(e, { type: 'history-change-undo', id, at });
      expect(view(e)).toEqual(original);
    }
    expect(e.actions.filter(a => a.type === 'history-change')).toHaveLength(3);
    expect(JSON.stringify(e).length).toBeLessThan(30000);
  });

  it('recalculates score mode, rejects unresolved corrections atomically, and preserves earlier rounds', () => {
    let e = createSwissEvent('scores', '分数重算', people, 'score', { ...defaultSeriesConfig, defaultBestOf: 1 }, at, { normal: 1, decisive: 1 }, 16);
    e = batch(act(e, randomFirstRound(e, 12, 'first', at)), 'swiss');
    const original = view(e), m = original.event.swiss.rounds[2]!.matches[0]!;
    const game = seriesPayload(m.result!).games[0]!;
    const leftWon = m.result!.decision.status === 'decided' && m.result!.decision.winnerEntryId === m.entryIds[0];
    const action: Extract<SwissEventAction, { type: 'history-change' }> = { type: 'history-change', id: 'scores-revision', roundNumber: 3, matchId: m.matchId, seed: 55, operation: { actor: 'test', reason: '分数修正', at }, command: { kind: 'rescore', index: 1, expectedRevision: game.revision, scores: leftWon ? [['0'], ['100']] : [['100'], ['0']] } };
    const v = view(act(e, action));
    expect(v.event.swiss.rounds.slice(0, 2)).toEqual(original.event.swiss.rounds.slice(0, 2));
    expect(v.event.swiss.status).toBe('completed');
    const baseline = JSON.stringify(e);
    expect(() => act(e, { ...action, command: { kind: 'rescore', index: 1, expectedRevision: game.revision, scores: [['50'], ['50']] } })).toThrow();
    expect(JSON.stringify(e)).toBe(baseline);
  });

  it('keeps valid manual results and seeded playoff constraints after correcting a result', () => {
    let e = fixture(16);
    // Complete one unchanged first-round match manually before the simulation batch.
    const protectedMatch = view(e).event.swiss.rounds[0]!.matches[1]!;
    e = act(e, { type: 'series', roundNumber: 1, matchId: protectedMatch.matchId, command: { kind: 'record-winner', winnerEntryId: protectedMatch.entryIds[0], expectedMatchRevision: 0 }, operation: { actor: 'test', reason: '真实赛果', at } });
    e = batch(e, 'swiss');
    e = act(e, { type: 'playoff-confirm', configuration: { format: 'single-elimination-8', drawMethod: 'swiss-seeded' }, seed: 13, seriesConfig: { ...defaultSeriesConfig, defaultBestOf: 1 }, at });
    e = batch(e, 'champion', 'playoffs');
    const oldResult = view(e).event.swiss.rounds[0]!.matches[1]!.result;
    const next = act(e, change(e)), v = view(next);
    expect(v.event.swiss.rounds[0]!.matches[1]!.result).toEqual(oldResult);
    expect(v.event.playoffs.status).toBe('completed');
    if (!('tournament' in v.event.playoffs)) throw Error('missing playoffs');
    expect(v.event.playoffs.configuration.drawMethod).toBe('swiss-seeded');
    expect(view(JSON.parse(JSON.stringify(next)))).toEqual(v);
    expect(() => act(next, change(next))).toThrow('重复');
  });
});
