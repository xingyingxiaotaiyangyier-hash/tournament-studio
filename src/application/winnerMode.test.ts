import { describe, expect, it } from 'vitest';
import type { Tournament, Workspace } from '../domain/models';
import { createRegisteredTournament } from './actions';
import { commitSeriesPreview, prepareSeriesChange, seriesPayload } from './seriesActions';
import { defaultSeriesConfig } from '../core/scorekeeping/config';
import { emptyWorkspace, decodeWorkspace, persistWorkspace } from '../infrastructure/storage';
import { singleElimination8 } from '../templates/single-elimination-8';
import { modifiedDoubleElimination10A } from '../templates/modified-double-elimination-10-a';
import { champion } from '../core/engine';

const op = { actor: '裁判', reason: '确认本局胜者', at: '2026-10-11T12:00:00.000Z' };
function state(ten = false, bestOf = 3, mode: 'winner' | 'score' = 'winner') {
  const base = emptyWorkspace();
  base.participants = Array.from({ length: ten ? 10 : 8 }, (_, i) => ({ id: `p${i}`, name: `队伍${i}`, attributes: {}, extensions: {} }));
  base.registration = base.participants.map(item => item.id);
  return createRegisteredTournament(base, 'event', '验收', op.at, { ...structuredClone(defaultSeriesConfig), defaultBestOf: bestOf }, ten ? modifiedDoubleElimination10A : singleElimination8, mode);
}
function record(event: Tournament, id = 'M1', side = 0) {
  const match = event.matches.find(item => item.id === id)!;
  return prepareSeriesChange(event, id, { kind: 'record-winner', winnerEntryId: match.entryIds[side]!, expectedMatchRevision: match.result?.revision ?? 0 }, op).next;
}
function restore(event: Tournament) {
  const wrapper = state(event.entries.length === 10);
  wrapper.tournaments = [event];
  return decodeWorkspace(JSON.stringify(wrapper)).tournaments[0]!;
}

describe('event-level winner mode', () => {
  it.each([1, 3, 5, 7, 9])('counts BO%s wins without scores, stops at threshold and advances through existing engine', bo => {
    let event = state(false, bo).tournaments[0]!;
    for (let i = 0; i <= Math.floor(bo / 2); i++) {
      event = record(event);
      expect(event.matches[0]!.status).toBe(i < Math.floor(bo / 2) ? 'pending' : 'completed');
      if (i < Math.floor(bo / 2)) expect(event.matches[4]!.entryIds[0]).toBeNull();
    }
    expect(event.matches[4]!.entryIds[0]).toBe(event.matches[0]!.entryIds[0]);
    const games = seriesPayload(event.matches[0]!.result!).games;
    expect(games.every(game => !('scores' in game.input) && !('rule' in game.input))).toBe(true);
    expect(() => record(event)).toThrow();
    expect(restore(event)).toEqual(event);
  });
  it('rejects duplicate and stale submissions, wrong entrants, unfinished dependencies and mixed mode operations', () => {
    const event = state().tournaments[0]!;
    const command = { kind: 'record-winner' as const, winnerEntryId: event.matches[0]!.entryIds[0]!, expectedMatchRevision: 0 };
    const change = prepareSeriesChange(event, 'M1', command, op);
    expect(() => prepareSeriesChange(change.next, 'M1', command, op)).toThrow('重复');
    expect(() => prepareSeriesChange(event, 'M1', { ...command, winnerEntryId: 'unknown' }, op)).toThrow();
    expect(() => prepareSeriesChange(event, 'M1', { ...command, winnerEntryId: null as unknown as string }, op)).toThrow();
    expect(() => prepareSeriesChange(event, 'M5', command, op)).toThrow();
    expect(() => prepareSeriesChange(event, 'M1', { kind: 'record', scores: [['1'], ['0']] }, op)).toThrow();
    expect(() => prepareSeriesChange(state(false, 3, 'score').tournaments[0]!, 'M1', command, op)).toThrow();
    const committed = commitSeriesPreview(event, JSON.stringify(event), change.next);
    expect(() => commitSeriesPreview(committed, JSON.stringify(event), change.next)).toThrow();
  });
  it('undoes a game, archives later games, reselects and supports reasoned adjudication and revocation', () => {
    const event = record(record(state().tournaments[0]!));
    const undo = prepareSeriesChange(event, 'M1', { kind: 'select-winner', index: 1, expectedRevision: 1, winnerEntryId: null }, op);
    expect(undo.removedGames).toHaveLength(1);
    expect(undo.next.matches[4]!.entryIds[0]).toBeNull();
    expect(seriesPayload(undo.next.history.at(-1)!.previous!).games).toHaveLength(2);
    expect(() => record(undo.next)).toThrow();
    expect(() => prepareSeriesChange(undo.next, 'M1', { kind: 'select-winner', index: 1, expectedRevision: 2, winnerEntryId: null }, op)).toThrow();
    const command = { kind: 'adjudicate' as const, index: 1, expectedRevision: 2, winnerEntryId: event.matches[0]!.entryIds[1]! };
    expect(() => prepareSeriesChange(undo.next, 'M1', command, { ...op, reason: '' })).toThrow();
    const decided = prepareSeriesChange(undo.next, 'M1', command, op).next;
    const revoked = prepareSeriesChange(decided, 'M1', { kind: 'revoke', index: 1, expectedRevision: 3 }, op).next;
    const selected = prepareSeriesChange(revoked, 'M1', { kind: 'select-winner', index: 1, expectedRevision: 4, winnerEntryId: event.matches[0]!.entryIds[1]! }, op).next;
    const finished = record(selected, 'M1', 1);
    expect(finished.matches[4]!.entryIds[0]).toBe(event.matches[0]!.entryIds[1]);
    expect(seriesPayload(finished.matches[0]!.result!).games[0]!.history.map(item => item.action)).toEqual(['record', 'clear-winner', 'adjudicate', 'revoke', 'select-winner']);
    expect(restore(finished)).toEqual(finished);
  });
  it.each([false, true])('completes existing format (ten=%s), then safely clears downstream results on undo', ten => {
    let event = state(ten, 1).tournaments[0]!;
    for (const match of event.matches) event = record(event, match.id);
    expect(champion(event)).toBeDefined();
    const id = ten ? 'M3' : 'M1';
    const change = prepareSeriesChange(event, id, { kind: 'select-winner', index: 1, expectedRevision: 1, winnerEntryId: null }, op);
    expect(change.invalidatedMatchIds).toContain(ten ? 'M13' : 'M5');
    expect(change.invalidatedMatchIds).toContain('M7');
    if (ten) expect(change.invalidatedMatchIds).toContain('M18');
    expect(champion(change.next)).toBeUndefined();
    expect(restore(change.next)).toEqual(change.next);
    expect(champion(event)).toBeDefined();
  });
  it('rejects mode changes even before recording any game and leaves old score saves unchanged', () => {
    const original = state(false, 3, 'score');
    const raw = JSON.stringify(original);
    expect(original.tournaments[0]!.scoringMode).toBeUndefined();
    expect(JSON.stringify(decodeWorkspace(raw))).toBe(raw);
    const combined = createRegisteredTournament(original, 'winner-event', '胜者赛事', op.at, defaultSeriesConfig, singleElimination8, 'winner');
    expect(decodeWorkspace(JSON.stringify(combined))).toEqual(combined);
    expect(JSON.stringify(combined.tournaments[0])).toBe(JSON.stringify(original.tournaments[0]));
    const changed = structuredClone(original); changed.tournaments[0]!.scoringMode = 'winner';
    let writes = 0;
    expect(() => persistWorkspace({ getItem: (key?: string) => key === 'tournament-studio.import-transaction.v1' || key === 'tournament-studio.migration.v1' || key === 'tournament-studio.team-deletion.v1' ? null : raw, setItem: () => { writes++; } }, raw, changed)).toThrow('不能切换');
    expect(writes).toBe(0);
    expect(() => commitSeriesPreview(original.tournaments[0]!, JSON.stringify(original.tournaments[0]), changed.tournaments[0]!)).toThrow('不能切换');
    const base = emptyWorkspace();
    expect(() => createRegisteredTournament(base, 'x', 'x', op.at, undefined, singleElimination8, 'winner')).toThrow('配置 BO');
  });
  it('rejects persisted mixed-mode games, forged winners, missing audit and invalid event mode', () => {
    const event = record(state(false, 1).tournaments[0]!);
    const corruptions: ((value: Tournament) => void)[] = [
      value => { value.scoringMode = 'score'; },
      value => { const input = seriesPayload(value.matches[0]!.result!).games[0]!.input; if (input.mode === 'winner') input.winnerEntryId = 'unknown'; },
      value => { seriesPayload(value.matches[0]!.result!).games[0]!.history = []; },
      value => { (value as unknown as { scoringMode: string }).scoringMode = 'invalid'; },
    ];
    for (const corrupt of corruptions) { const value = structuredClone(event); corrupt(value); expect(() => restore(value)).toThrow(); }
    const mixed: Workspace = state();
    mixed.tournaments[0] = event;
    const input = seriesPayload(event.matches[0]!.result!).games[0]!.input;
    Object.assign(input, { scores: [['1'], ['0']] });
    expect(() => decodeWorkspace(JSON.stringify(mixed))).toThrow();
  });
});
