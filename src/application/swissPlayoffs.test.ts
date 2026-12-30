import { describe, expect, it } from 'vitest';
import { appendSwissAction, createSwissEvent, replaySwissEvent } from './swissActions';
import type { SwissEvent, SwissEventAction, MultiStageWorkspace } from '../domain/swissEvent';
import { defaultSeriesConfig, resolveBestOf } from '../core/scorekeeping/config';
import { prepareSwissDraw } from '../core/swiss/pairing';
import { swissMatchBo } from './swissBo';
import { swissRoundTournament } from './swissMatchAdapter';
import { playoffHalves, playoffTemplate, preparePlayoffs } from './playoffDraw';
import { exportMultiStageBackup, parseMultiStageBackup } from '../infrastructure/multiStageBackup';
import { decodeMultiStageWorkspace, emptyMultiStageWorkspace, persistMultiStage } from '../infrastructure/multiStageStorage';
import { champion } from '../core/engine';
import { calculateSwissStandings } from '../core/swiss/standings';

const at = '2026-10-15T00:00:00.000Z';
const apply = (e: SwissEvent, a: SwissEventAction) => appendSwissAction(e, e.actions.length, a);
function fixture(mode: 'score' | 'winner' = 'winner', normal = 3, decisive = 5) {
  const e = createSwissEvent('phase3', 'Phase3', Array.from({ length: 16 }, (_, i) => ({ id: `p${i}`, name: `Team${i}`, attributes: {}, extensions: {} })), mode, structuredClone(defaultSeriesConfig), at, { normal, decisive });
  return apply(e, { type: 'draw', proposal: { id: 'first', roundNumber: 1, baseRevision: 0, method: 'manual', createdAt: at,
    pairings: Array.from({ length: 8 }, (_, i) => ({ matchId: `R1M${i + 1}`, entryIds: [e.entries[i * 2]!.id, e.entries[i * 2 + 1]!.id] })) } });
}
function finishSwiss(mode: 'score' | 'winner' = 'winner', normal = 3, decisive = 5) {
  let e = fixture(mode, normal, decisive);
  for (let round = 1; round <= 5; round++) {
    const matches = replaySwissEvent(e).event.swiss.rounds.at(-1)!.matches;
    for (const m of matches) e = apply(e, { type: 'simulation', roundNumber: round, matchId: m.matchId, mode: 'match', seed: 100 + round, at });
    if (round < 5) {
      const { proposal, repeatedPairs, minimumRematches } = prepareSwissDraw(replaySwissEvent(e).event.swiss, round + 1, `draw${round}`, at, 33 + round);
      if (minimumRematches) proposal.rematchConfirmation = { entryPairs: repeatedPairs, reason: '测试确认', unavoidableReason: '完整匹配证明', confirmedBy: 'test', confirmedAt: at };
      e = apply(e, { type: 'draw', proposal });
    }
  }
  return e;
}
function restore(e: SwissEvent) {
  const state: MultiStageWorkspace = { ...emptyMultiStageWorkspace(), version: e.version, events: [e], activeEventId: e.id };
  return parseMultiStageBackup(exportMultiStageBackup(state)).events[0]!;
}

describe('Swiss Phase 3 and existing knockout engine', () => {
  it('classifies all nine normal/decisive pre-match records independently of final results', () => {
    const e = finishSwiss('winner', 1, 1), view = replaySwissEvent(e), stage = view.event.swiss;
    const seen = new Map<string, boolean>();
    for (const round of stage.rounds) {
      const before = calculateSwissStandings(stage.entries, stage.rounds.filter(r => r.number < round.number), stage.rules);
      for (const match of round.matches) {
        const record = before.find(r => r.entryId === match.entryIds[0])!;
        seen.set(`${record.wins}-${record.losses}`, swissMatchBo(e, view, round.number, match.matchId).decisive);
      }
    }
    expect(Object.fromEntries(seen)).toEqual({ '0-0': false, '1-0': false, '0-1': false, '1-1': false, '2-0': true, '0-2': true, '2-1': true, '1-2': true, '2-2': true });
  });
  it.each([1, 3, 5, 7])('uses custom BO%s, preserves progress and a sticky lock after undo', bo => {
    let e = fixture('winner', bo, bo + 2);
    e = apply(e, { type: 'simulation', roundNumber: 1, matchId: 'R1M1', mode: 'next', seed: 42, at });
    expect(swissMatchBo(e, replaySwissEvent(e), 1, 'R1M1')).toEqual({ decisive: false, bestOf: bo });
    expect(replaySwissEvent(restore(e))).toEqual(replaySwissEvent(e));
    e = apply(e, { type: 'simulation', roundNumber: 1, matchId: 'R1M1', mode: 'undo', seed: 42, at });
    const round = replaySwissEvent(restore(e)).event.swiss.rounds[0]!;
    expect(round.matches[0]!.result).toBeNull(); expect(round.startedAt).toBe(at);
    expect(() => apply(e, { type: 'draft', selections: e.entries.map(p => p.id), at })).toThrow('已开始');
  });
  it.each(['score', 'winner'] as const)('completes 33 matches with mixed classifications and retains %s history', mode => {
    const e = finishSwiss(mode), view = replaySwissEvent(e);
    expect(view.event.swiss.status).toBe('completed');
    expect(view.event.swiss.rounds.flatMap(r => r.matches)).toHaveLength(33);
    const round3 = view.event.swiss.rounds[2]!;
    expect(round3.matches.map(m => swissMatchBo(e, view, 3, m.matchId).decisive).filter(Boolean)).toHaveLength(4);
    for (const round of view.event.swiss.rounds) for (const m of round.matches) {
      const rule = swissMatchBo(e, view, round.number, m.matchId);
      expect(m.result!.payload.bestOf).toBe(rule.bestOf);
      expect(resolveBestOf(swissRoundTournament(e, view, round.number).seriesConfig!, swissRoundTournament(e, view, round.number).template, m.matchId)).toBe(rule.bestOf);
    }
    expect(replaySwissEvent(restore(e))).toEqual(view);
    expect(JSON.stringify(e).length).toBeLessThan(40000);
  });
  it('retains Phase 2 BO and results on upgrade, and rejects unknown fields', () => {
    let e = fixture(); e.version = 1; delete e.swissBo; e.seriesConfig.defaultBestOf = 7;
    e = apply(e, { type: 'series', roundNumber: 1, matchId: 'R1M1', command: { kind: 'record-winner', winnerEntryId: e.entries[0]!.id, expectedMatchRevision: 0 }, operation: { actor: 'test', reason: '人工录入', at } });
    const old = replaySwissEvent(e).event.swiss.rounds[0]!.matches[0]!.result;
    const next = apply(e, { type: 'simulation', roundNumber: 1, matchId: 'R1M2', mode: 'next', seed: 42, at });
    expect(next.swissBo).toEqual({ normal: 7, decisive: 7 });
    expect(replaySwissEvent(restore(next)).event.swiss.rounds[0]!.matches[0]!.result).toEqual(old);
    expect(() => restore({ ...next, future: true } as SwissEvent)).toThrow('未知字段');
  });
  it('preserves manual partial games and prevents simulation over a pending tie', () => {
    let e = fixture('score');
    e = apply(e, { type: 'series', roundNumber: 1, matchId: 'R1M1', command: { kind: 'record', scores: [['20'], ['20']] }, operation: { actor: 'test', reason: '平局', at } });
    expect(() => apply(e, { type: 'simulation', roundNumber: 1, matchId: 'R1M1', mode: 'match', seed: 0, at })).toThrow();
    e = apply(e, { type: 'series', roundNumber: 1, matchId: 'R1M1', command: { kind: 'adjudicate', index: 1, expectedRevision: 1, winnerEntryId: e.entries[0]!.id }, operation: { actor: 'test', reason: '裁判确认', at } });
    const game = (replaySwissEvent(e).event.swiss.rounds[0]!.matches[0]!.result!.payload.games as unknown[])[0];
    e = apply(e, { type: 'simulation', roundNumber: 1, matchId: 'R1M1', mode: 'match', seed: 0, at });
    expect((replaySwissEvent(restore(e)).event.swiss.rounds[0]!.matches[0]!.result!.payload.games as unknown[])[0]).toEqual(game);
  });
  it.each(['single-elimination-8', 'modified-double-elimination-8-a'] as const)('derives actual halves and satisfies seeded constraints for %s across 100 draws', format => {
    const e = finishSwiss(), view = replaySwissEvent(e), halves = playoffHalves(playoffTemplate(format));
    const original = JSON.stringify(e);
    for (let seed = 0; seed < 100; seed++) {
      const p = preparePlayoffs(e, view, { format, drawMethod: 'swiss-seeded' }, seed, defaultSeriesConfig, at);
      const top = p.qualification.entries.filter(r => r.losses === 0);
      expect(top).toHaveLength(2);
      expect(halves.findIndex(h => h.includes(top[0]!.playoffSeed))).not.toBe(halves.findIndex(h => h.includes(top[1]!.playoffSeed)));
      for (const row of top) {
        const match = p.tournament.matches.find(m => m.entryIds.includes(row.entryId))!;
        const other = p.qualification.entries.find(r => r.entryId === match.entryIds.find(id => id !== row.entryId))!;
        expect(other.losses).toBe(2);
      }
      expect(new Set(p.tournament.entries.map(e => e.id)).size).toBe(8);
    }
    expect(JSON.stringify(e)).toBe(original);
  });
  it.each([
    ['single-elimination-8', 'random', 'score'], ['single-elimination-8', 'swiss-seeded', 'winner'],
    ['modified-double-elimination-8-a', 'random', 'winner'], ['modified-double-elimination-8-a', 'swiss-seeded', 'score'],
  ] as const)('runs %s / %s / %s to a champion, restores and protects dependencies', (format, drawMethod, mode) => {
    let e = finishSwiss(mode, 1, 3);
    const action: SwissEventAction = { type: 'playoff-confirm', configuration: { format, drawMethod }, seed: 53, seriesConfig: { ...defaultSeriesConfig, defaultBestOf: 3 }, at };
    e = apply(e, action);
    expect(() => apply(restore(e), action)).toThrow('锁定');
    const lastSwiss = replaySwissEvent(e).event.swiss.rounds.at(-1)!;
    expect(() => apply(e, { type: 'simulation', roundNumber: 5, matchId: lastSwiss.matches[0]!.matchId, mode: 'undo', seed: 0, at })).toThrow('只读');
    const p = replaySwissEvent(e).event.playoffs;
    if (!('tournament' in p)) throw Error('fixture');
    const first = p.tournament.matches[0]!;
    e = apply(e, { type: 'playoff-series', matchId: first.id, command: mode === 'winner' ? { kind: 'record-winner', winnerEntryId: first.entryIds[0]!, expectedMatchRevision: 0 } : { kind: 'record', scores: [['90'], ['10']] }, operation: { actor: 'test', reason: '八强人工录入', at } });
    for (const match of p.tournament.matches) e = apply(e, { type: 'playoff-simulation', matchId: match.id, mode: 'match', seed: 55, at });
    const final = replaySwissEvent(restore(e)).event.playoffs;
    if (!('tournament' in final)) throw Error('fixture');
    expect(final.status).toBe('completed'); expect(champion(final.tournament)).toBeDefined();
    expect(final.tournament.matches).toHaveLength(format === 'single-elimination-8' ? 7 : 14);
    expect(() => apply(e, { type: 'playoff-simulation', matchId: p.tournament.matches[0]!.id, mode: 'undo', seed: 1, at })).toThrow('依赖');
    expect(replaySwissEvent(restore(e))).toEqual(replaySwissEvent(e));
  });
  it('rejects premature playoffs and invalid BO, seed, mode and downgrade', () => {
    const e = fixture(), view = replaySwissEvent(e);
    expect(() => preparePlayoffs(e, view, { format: 'single-elimination-8', drawMethod: 'random' }, 0, defaultSeriesConfig, at)).toThrow('尚未结束');
    for (const bo of [0, 2, NaN, Infinity]) expect(() => replaySwissEvent({ ...e, swissBo: { normal: bo, decisive: 3 } })).toThrow();
    expect(() => apply(e, { type: 'simulation', roundNumber: 1, matchId: 'R1M1', mode: 'next', seed: -1, at })).toThrow();
    expect(() => restore({ ...e, version: 1 })).toThrow();
  });
  it('uses existing BO configuration precedence without rewriting played playoff matches', () => {
    let e = finishSwiss('winner', 1, 1);
    e = apply(e, { type: 'playoff-confirm', configuration: { format: 'modified-double-elimination-8-a', drawMethod: 'random' }, seed: 42, seriesConfig: { ...defaultSeriesConfig, defaultBestOf: 3 }, at });
    e = apply(e, { type: 'playoff-simulation', matchId: 'W1', mode: 'next', seed: 42, at });
    expect(() => apply(e, { type: 'playoff-configure', seriesConfig: { ...defaultSeriesConfig, defaultBestOf: 1 }, at })).toThrow('已录入');
    e = apply(e, { type: 'playoff-configure', seriesConfig: { ...defaultSeriesConfig, defaultBestOf: 3, stageBestOf: { losers: 5 }, matchBestOf: { W2: 7 } }, at });
    const p = replaySwissEvent(restore(e)).event.playoffs;
    if (!('tournament' in p)) throw Error('fixture');
    expect(resolveBestOf(p.tournament.seriesConfig!, p.tournament.template, 'W1')).toBe(3);
    expect(resolveBestOf(p.tournament.seriesConfig!, p.tournament.template, 'W2')).toBe(7);
    expect(resolveBestOf(p.tournament.seriesConfig!, p.tournament.template, 'L1')).toBe(5);
    expect(replaySwissEvent(restore(e))).toEqual(replaySwissEvent(e));
  });
  it('keeps storage unchanged on quota failure and persists only the action journal', () => {
    const e = finishSwiss(), state: MultiStageWorkspace = { ...emptyMultiStageWorkspace(), version: 6, events: [e], activeEventId: e.id };
    let raw: string | null = null;
    const storage = { getItem: (key?: string) => key === 'tournament-studio.import-transaction.v1' || key === 'tournament-studio.migration.v1' || key === 'tournament-studio.team-deletion.v1' ? null : raw, setItem: (_: string, value: string) => { raw = value; } };
    persistMultiStage(storage, null, state); const saved = raw;
    expect(decodeMultiStageWorkspace(raw)).toEqual(state);
    storage.setItem = () => { const error = new Error('full'); error.name = 'QuotaExceededError'; throw error; };
    expect(() => persistMultiStage(storage, raw, { ...state, revision: 1 })).toThrow(/容量|空间|存储/); expect(raw).toBe(saved);
    expect(JSON.stringify(state)).not.toContain('roundTournaments');
  });
});
