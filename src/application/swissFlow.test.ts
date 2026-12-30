import { describe, expect, it } from 'vitest';
import { appendSwissAction, createSwissEvent, replaySwissEvent } from './swissActions';
import { defaultSeriesConfig } from '../core/scorekeeping/config';
import { prepareSwissDraw } from '../core/swiss/pairing';
import { calculateSwissStandings } from '../core/swiss/standings';
import { swissRoundTournament } from './swissMatchAdapter';
import { parseMultiStageBackup, exportMultiStageBackup } from '../infrastructure/multiStageBackup';
import { emptyMultiStageWorkspace } from '../infrastructure/multiStageStorage';
import type { SwissEvent, SwissEventAction } from '../domain/swissEvent';
import type { SeriesCommand } from './seriesActions';

const at = '2026-10-14T18:00:00.000Z';
const op = { actor: 'test', reason: '测试录入', at };
export function swissFixture(mode: 'score' | 'winner' = 'winner', bestOf = 1) {
  return createSwissEvent('test-swiss', '完整瑞士轮', Array.from({ length: 16 }, (_, i) => ({ id: `p${i}`, name: `瑞士队${i}`, attributes: {}, extensions: {} })), mode, { ...structuredClone(defaultSeriesConfig), defaultBestOf: bestOf }, at);
}
export function firstDraw(source: SwissEvent): SwissEventAction {
  return { type: 'draw', proposal: { id: 'first', roundNumber: 1, baseRevision: 0, method: 'manual', createdAt: at,
    pairings: Array.from({ length: 8 }, (_, i) => ({ matchId: `R1M${i + 1}`, entryIds: [source.entries[2 * i]!.id, source.entries[2 * i + 1]!.id] })) } };
}
export function command(source: SwissEvent, cmd: SeriesCommand, matchId = 'R1M1', roundNumber = 1) {
  return appendSwissAction(source, source.actions.length, { type: 'series', roundNumber, matchId, command: cmd, operation: op });
}

describe('Swiss manual flow through V0.5 engine', () => {
  it('saves incomplete drafts separately and confirms with an immutable snapshot', () => {
    const source = swissFixture();
    const draft = appendSwissAction(source, 0, { type: 'draft', selections: [source.entries[0]!.id, ...Array<string>(15).fill('')], at });
    const view = replaySwissEvent(draft);
    expect(view.event.swiss.rounds).toHaveLength(0);
    expect(view.draft[0]).toBe(source.entries[0]!.id);
    const confirmed = appendSwissAction(draft, 1, firstDraw(source));
    expect(replaySwissEvent(confirmed).event.swiss.rounds).toHaveLength(1);
    expect(source.actions).toHaveLength(0);
  });
  it('allows replacing confirmed but unstarted pairings, retaining both records', () => {
    let event = swissFixture(); event = appendSwissAction(event, 0, firstDraw(event));
    const replacement = firstDraw(event);
    if (replacement.type !== 'draw') throw Error('fixture');
    replacement.proposal.id = 'replacement'; replacement.proposal.baseRevision = 1;
    replacement.proposal.pairings.forEach(p => { p.matchId += '-new'; });
    event = appendSwissAction(event, 1, replacement);
    expect(replaySwissEvent(event).event.swiss.drawHistory).toHaveLength(2);
    expect(() => command(event, { kind: 'record-winner', winnerEntryId: event.entries[0]!.id, expectedMatchRevision: 0 })).toThrow();
  });
  it('retains BO progress, rejects duplicate submissions and locks after undo', () => {
    let event = swissFixture('winner', 3); event = appendSwissAction(event, 0, firstDraw(event));
    const winner = event.entries[0]!.id;
    event = command(event, { kind: 'record-winner', winnerEntryId: winner, expectedMatchRevision: 0 });
    expect(replaySwissEvent(event).event.swiss.rounds[0]!.matches[0]!.result!.decision.status).toBe('pending');
    expect(() => command(event, { kind: 'record-winner', winnerEntryId: winner, expectedMatchRevision: 0 })).toThrow('重复提交');
    const changed = command(event, { kind: 'select-winner', index: 1, expectedRevision: 1, winnerEntryId: null });
    const view = replaySwissEvent(changed);
    expect(view.event.swiss.rounds[0]!.startedAt).toBe(at);
    expect(() => appendSwissAction(changed, changed.actions.length, { type: 'draft', selections: view.draft, at })).toThrow('已开始');
    expect(view.history).toHaveLength(2);
  });
  it('uses the existing tie adjudication and revocation histories', () => {
    let event = swissFixture('score', 1); event = appendSwissAction(event, 0, firstDraw(event));
    event = command(event, { kind: 'record', scores: [['50'], ['50']] });
    event = command(event, { kind: 'adjudicate', index: 1, expectedRevision: 1, winnerEntryId: event.entries[0]!.id });
    expect(replaySwissEvent(event).event.swiss.rounds[0]!.matches[0]!.result!.decision.status).toBe('decided');
    event = command(event, { kind: 'revoke', index: 1, expectedRevision: 2 });
    expect(replaySwissEvent(event).event.swiss.rounds[0]!.matches[0]!.result!.decision.status).toBe('pending');
  });
  it.each([['winner', 1], ['winner', 3], ['winner', 5], ['score', 1], ['score', 3], ['score', 5]] as const)('completes all 33 matches and restores %s BO%s', (mode, bestOf) => {
    let event = swissFixture(mode, bestOf); event = appendSwissAction(event, 0, firstDraw(event));
    for (let number = 1; number <= 5; number++) {
      const view = replaySwissEvent(event);
      const round = view.event.swiss.rounds.at(-1)!;
      for (const match of round.matches) {
        for (let game = 0; game <= Math.floor(bestOf / 2); game++) {
          const cmd: SeriesCommand = mode === 'winner' ? { kind: 'record-winner', winnerEntryId: match.entryIds[0], expectedMatchRevision: game }
            : { kind: 'record', scores: [['75'], ['25']] };
          event = command(event, cmd, match.matchId, number);
        }
      }
      const done = replaySwissEvent(event);
      if (number < 5) {
        expect(done.event.swiss.status).toBe('active');
        const next = prepareSwissDraw(done.event.swiss, number + 1, `draw${number + 1}`, at, 42 + number);
        expect(next.minimumRematches).toBe(0);
        event = appendSwissAction(event, event.actions.length, { type: 'draw', proposal: next.proposal });
        expect(() => command(event, { kind: 'record', scores: [['1'], ['0']] }, round.matches[0]!.matchId, number)).toThrow('依赖');
      }
    }
    const view = replaySwissEvent(event);
    expect(view.event.swiss.status).toBe('completed');
    expect(view.event.playoffs.status).toBe('unconfigured');
    const rows = calculateSwissStandings(event.entries, view.event.swiss.rounds, view.event.swiss.rules);
    expect(rows.filter(r => r.status === 'qualified')).toHaveLength(8);
    expect(view.event.swiss.rounds.flatMap(r => r.matches)).toHaveLength(33);
    const state = { ...emptyMultiStageWorkspace(), events: [event], activeEventId: event.id };
    const restored = parseMultiStageBackup(exportMultiStageBackup(state));
    expect(replaySwissEvent(restored.events[0]!)).toEqual(view);
    expect(JSON.stringify(event).length).toBeLessThan(100000);
    // Engine's local "completed" round does not decide a Swiss champion.
    expect(swissRoundTournament(event, view, 5).status).toBe('completed');
  });
  it('rejects altered pairing algorithm records and a false rematch exception', () => {
    let event = swissFixture(); event = appendSwissAction(event, 0, firstDraw(event));
    for (const match of replaySwissEvent(event).event.swiss.rounds[0]!.matches) event = command(event, { kind: 'record-winner', winnerEntryId: match.entryIds[0], expectedMatchRevision: 0 }, match.matchId);
    const { proposal } = prepareSwissDraw(replaySwissEvent(event).event.swiss, 2, 'next', at, 42);
    proposal.rematchConfirmation = { entryPairs: [], reason: 'wrong', unavoidableReason: 'wrong', confirmedBy: 'test', confirmedAt: at };
    expect(() => appendSwissAction(event, event.actions.length, { type: 'draw', proposal })).toThrow('存在无重赛方案');
    delete proposal.rematchConfirmation; proposal.algorithm!.version = '999';
    expect(() => appendSwissAction(event, event.actions.length, { type: 'draw', proposal })).toThrow('算法记录');
  });
});
