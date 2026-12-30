import { describe, expect, it } from 'vitest';
import { createRegisteredTournament, prepareScore } from './actions';
import { commitSeriesPreview, configureSeries, prepareSeriesChange, seriesPayload } from './seriesActions';
import { defaultSeriesConfig, resolveBestOf, validateSeriesConfig } from '../core/scorekeeping/config';
import { aggregateSeries, validateBestOf } from '../core/scorekeeping/series';
import { recordGame } from '../core/scorekeeping/adjudication';
import { singleElimination8 } from '../templates/single-elimination-8';
import { decodeWorkspace, emptyWorkspace } from '../infrastructure/storage';
import { champion } from '../core/engine';
import type { Tournament, Workspace } from '../domain/models';

const op = { actor: '测试裁判', reason: '核对记录', at: '2026-10-11T09:00:00.000Z' };
function workspace(series = true, bestOf = 3): Workspace {
  const state = emptyWorkspace();
  state.participants = Array.from({ length: 8 }, (_, i) => ({ id: `p${i}`, name: `选手${i}`, attributes: {}, extensions: {} }));
  state.registration = state.participants.map(item => item.id);
  return createRegisteredTournament(state, 'test', '测试赛事', op.at, series ? { ...structuredClone(defaultSeriesConfig), defaultBestOf: bestOf } : undefined);
}
function fixture(bestOf = 3) { return workspace(true, bestOf).tournaments[0]!; }
function append(tournament: Tournament, matchId = 'M1', left = '10', right = '0') {
  return prepareSeriesChange(tournament, matchId, { kind: 'record', scores: [[left], [right]] }, op).next;
}
function restore(tournament: Tournament) {
  const state = workspace(); state.tournaments = [tournament];
  return decodeWorkspace(JSON.stringify(state)).tournaments[0]!;
}

describe('custom BO configuration', () => {
  it.each([0, -1, 2, 2.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 2])('rejects invalid BO %s', value => {
    expect(() => validateBestOf(value)).toThrow();
  });
  it('resolves match > stage > tournament and restores inheritance when overrides are removed', () => {
    const config = { ...structuredClone(defaultSeriesConfig), defaultBestOf: 7, stageBestOf: { knockout: 9 }, matchBestOf: { M1: 11 } };
    expect(resolveBestOf(config, singleElimination8, 'M1')).toBe(11);
    expect(resolveBestOf(config, singleElimination8, 'M2')).toBe(9);
    config.matchBestOf = {} as typeof config.matchBestOf;
    expect(resolveBestOf(config, singleElimination8, 'M1')).toBe(9);
    config.stageBestOf = {} as typeof config.stageBestOf;
    expect(resolveBestOf(config, singleElimination8, 'M1')).toBe(7);
    expect(() => resolveBestOf(config, singleElimination8, 'missing')).toThrow();
    expect(() => validateSeriesConfig({ ...config, matchBestOf: { M99: 3 } }, singleElimination8)).toThrow();
    expect(() => validateSeriesConfig({ ...config, stageBestOf: { missing: 3 } }, singleElimination8)).toThrow();
  });
  it.each([1, 3, 5, 7, 9, 11, 101])('aggregates BO%s until the last possible game for either side', bestOf => {
    for (const winnerSide of [0, 1]) {
      const games = [];
      for (let n = 1; n <= bestOf; n++) {
        const side = n === bestOf ? winnerSide : n % 2;
        games.push(recordGame({ id: `g${n}`, seriesId: 's', index: n, entryIds: ['a', 'b'], rule: defaultSeriesConfig.gameRule,
          scores: side ? [['0'], ['1']] : [['1'], ['0']] }, op));
        const result = aggregateSeries('s', ['a', 'b'], bestOf, games);
        expect(result.status).toBe(n === bestOf ? 'completed' : 'in-progress');
        if (n === bestOf) expect(result.decision).toMatchObject({ winnerEntryId: winnerSide ? 'b' : 'a' });
      }
    }
    expect(aggregateSeries('s', ['a', 'b'], Number.MAX_SAFE_INTEGER, []).nextGameIndex).toBe(1);
  });
  it('keeps question count, decimal range and scoring direction independent of BO', () => {
    let tournament = fixture(7);
    tournament = configureSeries(tournament, { ...tournament.seriesConfig!, gameRule: { id: 'mean-variance', version: 1, min: '-1', max: '2', decimalPlaces: 2, higherWins: false } });
    const change = prepareSeriesChange(tournament, 'M1', { kind: 'record', scores: [['0.10', '0.20'], ['1', '1']] }, op);
    expect(seriesPayload(change.next.matches[0]!.result!).left).toBe(1);
    expect(change.next.matches[0]!.status).toBe('pending');
    expect(change.next.matches[4]!.entryIds[0]).toBeNull();
  });
  it('locks rules of played matches but allows changes to unplayed effective configurations', () => {
    const tournament = append(fixture());
    expect(() => configureSeries(tournament, { ...tournament.seriesConfig!, defaultBestOf: 7 })).toThrow();
    const next = configureSeries(tournament, { ...tournament.seriesConfig!, matchBestOf: { M2: 9 } });
    expect(resolveBestOf(next.seriesConfig!, next.template, 'M2')).toBe(9);
    expect(() => configureSeries(tournament, { ...tournament.seriesConfig!, gameRule: { ...defaultSeriesConfig.gameRule, max: '200' } })).toThrow();
    expect(() => configureSeries(workspace(false).tournaments[0]!, defaultSeriesConfig)).toThrow();
  });
});

describe('console series actions and compatibility', () => {
  it('does not advance an unfinished series or tied game; adjudication, replacement and revoke are audited', () => {
    let tournament = append(fixture());
    tournament = append(tournament, 'M1', '5', '5');
    expect(tournament.matches[4]!.entryIds[0]).toBeNull();
    expect(() => append(tournament)).toThrow();
    const entryIds = tournament.matches[0]!.entryIds;
    const command = { kind: 'adjudicate' as const, index: 2, expectedRevision: 1, winnerEntryId: entryIds[0]! };
    expect(() => prepareSeriesChange(tournament, 'M1', command, { ...op, reason: ' ' })).toThrow();
    const decided = prepareSeriesChange(tournament, 'M1', command, op).next;
    expect(decided.matches[4]!.entryIds[0]).toBe(entryIds[0]);
    expect(seriesPayload(decided.matches[0]!.result!).games[1]!.adjudication).toMatchObject({ winnerEntryId: entryIds[0], reason: op.reason, actor: op.actor });
    const replaced = prepareSeriesChange(decided, 'M1', { ...command, expectedRevision: 2, winnerEntryId: entryIds[1]! }, op).next;
    expect(replaced.matches[4]!.entryIds[0]).toBeNull();
    const revoked = prepareSeriesChange(replaced, 'M1', { kind: 'revoke', index: 2, expectedRevision: 3 }, op).next;
    expect(seriesPayload(revoked.matches[0]!.result!).games[1]!.history.map(item => item.action)).toEqual(['record', 'adjudicate', 'adjudicate', 'revoke']);
    expect(restore(revoked)).toEqual(revoked);
    expect(() => prepareSeriesChange(decided, 'M1', command, op)).toThrow();
  });
  it('previews and archives invalid downstream results, and refuses stale or double commits', () => {
    let tournament = fixture(1);
    for (let n = 1; n <= 7; n++) tournament = append(tournament, `M${n}`);
    expect(champion(restore(tournament))).toBeDefined();
    const baseline = JSON.stringify(tournament);
    const preview = prepareSeriesChange(tournament, 'M1', { kind: 'rescore', index: 1, expectedRevision: 1, scores: [['0'], ['10']] }, op);
    expect(JSON.stringify(tournament)).toBe(baseline);
    expect(preview.invalidatedMatchIds).toEqual(['M5', 'M7']);
    expect(preview.next.history.at(-1)!.clearedResults.map(item => item.matchId)).toEqual(['M5', 'M7']);
    expect(preview.next.matches[5]!.result).toEqual(tournament.matches[5]!.result);
    expect(champion(preview.next)).toBeUndefined();
    const committed = commitSeriesPreview(tournament, baseline, preview.next);
    expect(() => commitSeriesPreview(committed, baseline, preview.next)).toThrow();
    expect(restore(committed)).toEqual(committed);
    expect(() => append(committed, 'M7')).toThrow();
  });
  it('archives later games after a new pending prefix or earlier match completion', () => {
    let tournament = append(fixture(3));
    tournament = append(tournament, 'M1', '0', '10');
    tournament = append(tournament);
    const tied = prepareSeriesChange(tournament, 'M1', { kind: 'rescore', index: 1, expectedRevision: 1, scores: [['0'], ['0']] }, op);
    expect(tied.removedGames).toHaveLength(2);
    expect(seriesPayload(tied.next.history.at(-1)!.previous!).games).toHaveLength(3);
    expect(restore(tied.next)).toEqual(tied.next);
    const early = prepareSeriesChange(tournament, 'M1', { kind: 'rescore', index: 2, expectedRevision: 1, scores: [['10'], ['0']] }, op);
    expect(early.removedGames).toHaveLength(1);
    expect(early.next.matches[0]!.status).toBe('completed');
    expect(early.invalidatedMatchIds).toEqual([]);
  });
  it('rejects invalid scores, premature new games, wrong winners and automatic-result overrides', () => {
    const tournament = append(fixture(1));
    expect(() => append(tournament)).toThrow();
    expect(() => append(fixture(), 'M1', '101')).toThrow();
    expect(() => append(fixture(), 'M1', '0.1')).toThrow();
    expect(() => prepareScore(fixture(), 'M1', '1', '0', op.at)).toThrow();
    expect(() => prepareSeriesChange(tournament, 'M1', { kind: 'adjudicate', index: 1, expectedRevision: 1, winnerEntryId: 'missing' }, op)).toThrow();
    expect(() => prepareSeriesChange(tournament, 'M1', { kind: 'adjudicate', index: 1, expectedRevision: 1, winnerEntryId: tournament.matches[0]!.entryIds[0]! }, op)).toThrow();
  });
  it('preserves V0.1 JSON unchanged and supports old and new tournaments together', () => {
    const state = workspace(false);
    state.tournaments[0] = prepareScore(state.tournaments[0]!, 'M1', '3', '1', op.at).next;
    const legacy = JSON.stringify(state.tournaments[0]);
    const both = createRegisteredTournament(state, 'new', '逐局赛事', op.at, defaultSeriesConfig);
    const restored = decodeWorkspace(JSON.stringify(both));
    expect(JSON.stringify(restored.tournaments[0])).toBe(legacy);
    expect(restored.tournaments[0]!.seriesConfig).toBeUndefined();
    expect(() => append(restored.tournaments[0]!)).toThrow();
    expect(decodeWorkspace(JSON.stringify(state))).toEqual(state);
  });
  it('rejects forged winners, totals, BO, scores, missing audit and unsupported overrides on reload', () => {
    const tournament = append(fixture(1));
    const changes: ((event: Tournament) => void)[] = [
      event => { event.matches[0]!.result!.decision = { status: 'pending', reason: '伪造' }; },
      event => { event.matches[0]!.result!.payload.left = 9; },
      event => { event.matches[0]!.result!.payload.bestOf = 3; },
      event => { seriesPayload(event.matches[0]!.result!).games[0]!.input.scores = [['0'], ['100']]; },
      event => { seriesPayload(event.matches[0]!.result!).games[0]!.history = []; },
      event => { event.seriesConfig!.matchBestOf.M99 = 3; },
    ];
    for (const change of changes) { const bad = structuredClone(tournament); change(bad); expect(() => restore(bad)).toThrow(); }
  });
});
