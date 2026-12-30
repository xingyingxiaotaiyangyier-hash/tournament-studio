import { describe, expect, it } from 'vitest';
import { createSwissEvent, appendSwissAction, replaySwissEvent } from '../application/swissActions';
import { defaultSeriesConfig } from '../core/scorekeeping/config';
import { MULTISTAGE_KEY, decodeMultiStageWorkspace, emptyMultiStageWorkspace, persistMultiStage } from './multiStageStorage';
import { parseMultiStageBackup, exportMultiStageBackup } from './multiStageBackup';
import { decodeWorkspace, emptyWorkspace, STORAGE_KEY } from './storage';
import { exportBackup, parseBackup } from './workspaceBackup';
import { WorkspaceCapacityError } from './workspaceCodec';

const at = '2026-10-14T18:00:00.000Z';
function fixture() {
  const participants = Array.from({ length: 16 }, (_, i) => ({ id: `p${i}`, name: `队${i}`, attributes: {}, extensions: {} }));
  let event = createSwissEvent('one', '第一届', participants, 'winner', { ...structuredClone(defaultSeriesConfig), defaultBestOf: 3 }, at);
  event = appendSwissAction(event, 0, { type: 'draw', proposal: { id: 'draw', roundNumber: 1, baseRevision: 0, method: 'manual', createdAt: at,
    pairings: Array.from({ length: 8 }, (_, i) => ({ matchId: `M${i}`, entryIds: [event.entries[2 * i]!.id, event.entries[2 * i + 1]!.id] })) } });
  event = appendSwissAction(event, 1, { type: 'series', roundNumber: 1, matchId: 'M0', command: { kind: 'record-winner', winnerEntryId: event.entries[0]!.id, expectedMatchRevision: 0 }, operation: { actor: 'test', reason: '测试', at } });
  return { ...emptyMultiStageWorkspace(), events: [event], activeEventId: event.id };
}
function memory(raw: string | null) {
  const values = new Map<string, string>();
  values.set(STORAGE_KEY, JSON.stringify(emptyWorkspace()));
  if (raw !== null) values.set(MULTISTAGE_KEY, raw);
  const writes: string[] = [];
  return { values, writes, getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { writes.push(key); values.set(key, value); } };
}

describe('isolated versioned Swiss storage', () => {
  it('stores, restores and exports the exact partial result, audits, locks and drafts', () => {
    const state = fixture(), storage = memory(null), old = storage.values.get(STORAGE_KEY);
    const raw = persistMultiStage(storage, null, state);
    const restored = decodeMultiStageWorkspace(raw);
    expect(restored).toEqual(state);
    expect(parseMultiStageBackup(exportMultiStageBackup(restored))).toEqual(state);
    expect(replaySwissEvent(restored.events[0]!)).toEqual(replaySwissEvent(state.events[0]!));
    expect(replaySwissEvent(restored.events[0]!).event.swiss.rounds[0]!.startedAt).toBe(at);
    expect(storage.values.get(STORAGE_KEY)).toBe(old);
    expect(storage.writes).toEqual([MULTISTAGE_KEY]);
  });
  it('keeps multiple Swiss events independent when switching and restoring', () => {
    const state = fixture();
    const second = structuredClone(state.events[0]!); second.id = 'two'; second.name = '第二届'; second.actions = [];
    state.events.push(second); state.activeEventId = 'two';
    const restored = parseMultiStageBackup(exportMultiStageBackup(state));
    expect(restored.activeEventId).toBe('two');
    expect(replaySwissEvent(restored.events[0]!).history).toHaveLength(1);
    expect(replaySwissEvent(restored.events[1]!).event.swiss.rounds).toHaveLength(0);
  });
  it('does not write on export, preview/cancel, corruption or stale import baseline', () => {
    const state = fixture(), raw = JSON.stringify(state), storage = memory(raw);
    const preview = parseMultiStageBackup(exportMultiStageBackup(state));
    expect(preview).toEqual(state); expect(storage.writes).toHaveLength(0);
    expect(() => persistMultiStage(storage, null, preview)).toThrow('另一页面');
    expect(storage.values.get(MULTISTAGE_KEY)).toBe(raw); expect(storage.writes).toHaveLength(0);
  });
  it('reports quota failure without replacing either store', () => {
    const state = fixture(), raw = JSON.stringify(state), storage = memory(raw);
    const before = [...storage.values];
    storage.setItem = () => { const error = new Error('full'); error.name = 'QuotaExceededError'; throw error; };
    expect(() => persistMultiStage(storage, raw, { ...state, revision: 1 })).toThrow(WorkspaceCapacityError);
    expect([...storage.values]).toEqual(before);
  });
  it.each(['{bad', 'null', '[]', '{"format":"tournament-studio-multistage","version":99}'])('rejects malformed data %s', raw => expect(() => decodeMultiStageWorkspace(raw)).toThrow());
  it.each(['version', 'unknown-field', 'unknown-command', 'forged-winner', 'duplicate-seat', 'invalid-audit', 'missing-event'])(
    'rejects semantic or structural corruption: %s', issue => {
      const state = fixture();
      if (issue === 'version') state.version = 99 as 1;
      if (issue === 'unknown-field') Object.assign(state.events[0]!, { futureScoring: 'unknown' });
      const action = state.events[0]!.actions[1]!;
      if (action.type !== 'series') throw Error('fixture');
      if (issue === 'unknown-command') Object.assign(action.command, { futureFlag: true });
      if (issue === 'forged-winner') Object.assign(action.command, { winnerEntryId: 'missing' });
      if (issue === 'invalid-audit') action.operation.reason = '';
      if (issue === 'missing-event') state.activeEventId = 'missing';
      if (issue === 'duplicate-seat') state.events[0]!.entries[1]!.id = state.events[0]!.entries[0]!.id;
      expect(() => decodeMultiStageWorkspace(JSON.stringify(state))).toThrow();
    });
  it('preserves the legacy parser/format and refuses to cross-import formats', () => {
    const old = emptyWorkspace(), swiss = fixture();
    expect(parseBackup(exportBackup(old))).toEqual(old);
    expect(decodeWorkspace(JSON.stringify(old))).toEqual(old);
    expect(() => parseBackup(exportMultiStageBackup(swiss))).toThrow();
    expect(() => parseMultiStageBackup(exportBackup(old))).toThrow();
  });
  it('checks signatures when a previously replayed event object is mutated', () => {
    const state = fixture(); replaySwissEvent(state.events[0]!);
    state.events[0]!.scoringMode = 'score';
    expect(() => replaySwissEvent(state.events[0]!)).toThrow();
  });
});
