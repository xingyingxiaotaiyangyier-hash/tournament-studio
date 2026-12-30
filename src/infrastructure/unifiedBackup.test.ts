import { describe, expect, it } from 'vitest';
import { exportUnifiedBackup, parseUnifiedBackup, importConflicts, mergeUnifiedBackup, persistUnifiedBackup } from './unifiedBackup';
import { commitUnifiedImport, recoverUnifiedImport, IMPORT_JOURNAL_KEY, IMPORT_KEYS, assertNoImport } from './unifiedTransaction';
import { emptyWorkspace, STORAGE_KEY, persistWorkspace, decodeWorkspace } from './storage';
import { emptyMultiStageWorkspace, MULTISTAGE_KEY, persistMultiStage, decodeMultiStageWorkspace } from './multiStageStorage';
import { exportBackup } from './workspaceBackup';
import { exportMultiStageBackup } from './multiStageBackup';
import { legacyFixture, swissFixture, act, at } from '../test/phase4Fixtures';
import { replaySwissEvent } from '../application/swissActions';
function fixture() {
  let event = swissFixture('grade'); event = act(event, { type: 'simulation', roundNumber: 1, matchId: 'R1M1', mode: 'next', seed: 42, at });
  return { legacy: legacyFixture(), multiStage: { ...emptyMultiStageWorkspace(), version: 3 as const, events: [event], activeEventId: event.id } };
}
const empty = () => ({ legacy: emptyWorkspace(), multiStage: emptyMultiStageWorkspace() });
function memory(before: [string | null, string | null] = [null, null]) {
  const map = new Map<string, string>(); before.forEach((v, i) => { if (v !== null) map.set(IMPORT_KEYS[i]!, v); }); map.set('unrelated', 'keep');
  return { map, getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => { map.set(k, v); }, removeItem: (k: string) => { map.delete(k); } };
}
describe('unified additive backup and durable import', () => {
  it('exports both stores, preserves full progress/audit and restores both with one confirmation', () => {
    const s = fixture(), bytes = exportUnifiedBackup(s.legacy, s.multiStage), incoming = parseUnifiedBackup(bytes);
    expect(incoming).toEqual(s);
    const next = mergeUnifiedBackup(empty(), incoming, 'reject'), storage = memory(); persistUnifiedBackup(storage, [null, null], next);
    expect(decodeWorkspace(storage.getItem(STORAGE_KEY))).toEqual(next.legacy);
    const restored = decodeMultiStageWorkspace(storage.getItem(MULTISTAGE_KEY)); expect(restored).toEqual(next.multiStage);
    expect(replaySwissEvent(restored.events[0]!)).toEqual(replaySwissEvent(s.multiStage.events[0]!));
    expect(storage.getItem(IMPORT_JOURNAL_KEY)).toBeNull(); expect(storage.getItem('unrelated')).toBe('keep');
  });
  it('accepts old standalone formats without altering the other store', () => {
    const s = fixture();
    expect(parseUnifiedBackup(exportBackup(s.legacy))).toEqual({ legacy: s.legacy, multiStage: null });
    expect(parseUnifiedBackup(exportMultiStageBackup(s.multiStage))).toEqual({ legacy: null, multiStage: s.multiStage });
    const raw = JSON.stringify(s.multiStage), storage = memory([null, raw]);
    const next = mergeUnifiedBackup({ legacy: emptyWorkspace(), multiStage: s.multiStage }, parseUnifiedBackup(exportBackup(s.legacy)), 'reject');
    persistUnifiedBackup(storage, [null, raw], next); expect(storage.getItem(MULTISTAGE_KEY)).toBe(raw);
  });
  it('rejects conflicts by default and only skips under explicit keep-local policy', () => {
    const s = fixture(), other = structuredClone(s); other.legacy.tournaments[0]!.name = 'incoming'; other.multiStage.events[0]!.name = 'incoming'; other.legacy.participants[0]!.name = 'changed';
    const before = JSON.stringify(s); expect(importConflicts(s, other).events).toHaveLength(2);
    expect(() => mergeUnifiedBackup(s, other, 'reject')).toThrow('冲突');
    const next = mergeUnifiedBackup(s, other, 'keep-local'); expect(next.legacy).toEqual(s.legacy); expect(next.multiStage).toEqual(s.multiStage); expect(next.added).toBe(0); expect(JSON.stringify(s)).toBe(before);
  });
  it('validates cross-type collisions, unknown fields and unsupported versions', () => {
    const s = fixture(); s.multiStage.events[0]!.id = s.legacy.tournaments[0]!.id; s.multiStage.activeEventId = s.multiStage.events[0]!.id;
    expect(() => parseUnifiedBackup(exportUnifiedBackup(s.legacy, s.multiStage))).toThrow('重复赛事');
    const data = JSON.parse(exportUnifiedBackup(emptyWorkspace(), emptyMultiStageWorkspace()));
    expect(() => parseUnifiedBackup(JSON.stringify({ ...data, version: 99 }))).toThrow();
    expect(() => parseUnifiedBackup(JSON.stringify({ ...data, future: true }))).toThrow();
    expect(() => parseUnifiedBackup('{bad')).toThrow();
  });
  it('detects current-store cross-type conflicts without modifying snapshots', () => {
    const s = fixture(), incoming = structuredClone(s); incoming.multiStage.events[0]!.id = 'old-event'; incoming.legacy.tournaments = [];
    expect(() => mergeUnifiedBackup(s, incoming, 'reject')).toThrow('冲突');
    expect(mergeUnifiedBackup(s, incoming, 'keep-local').multiStage).toEqual(s.multiStage);
  });
  it('does not write during preview/cancel and refuses stale baselines', () => {
    const s = fixture(), storage = memory(['old', null]), before = [...storage.map];
    mergeUnifiedBackup(empty(), parseUnifiedBackup(exportUnifiedBackup(s.legacy, s.multiStage)), 'reject');
    expect([...storage.map]).toEqual(before);
    expect(() => commitUnifiedImport(storage, [null, null], ['new-a', 'new-b'])).toThrow('已变化'); expect([...storage.map]).toEqual(before);
  });
  it.each([IMPORT_JOURNAL_KEY, STORAGE_KEY, MULTISTAGE_KEY])('rolls back quota failure at %s without losing original data', failKey => {
    const storage = memory(['old-a', 'old-b']), before = [...storage.map]; const write = storage.setItem; let fired = false;
    storage.setItem = (key, value) => { if (key === failKey && !fired) { fired = true; throw new DOMException('quota', 'QuotaExceededError'); } write(key, value); };
    expect(() => commitUnifiedImport(storage, ['old-a', 'old-b'], ['new-a', 'new-b'])).toThrow();
    expect([...storage.map]).toEqual(before);
  });
  it.each([0, 1, 2])('recovers interrupted transaction after %s successful writes', count => {
    const storage = memory(['old-a', 'old-b']);
    storage.setItem(IMPORT_JOURNAL_KEY, JSON.stringify({ version: 1, before: ['old-a', 'old-b'], after: ['new-a', 'new-b'] }));
    for (let i = 0; i < count; i++) storage.setItem(IMPORT_KEYS[i]!, `new-${i ? 'b' : 'a'}`);
    expect(() => assertNoImport(storage)).toThrow('暂停');
    expect(recoverUnifiedImport(storage)).toBe(count === 2 ? 'committed' : 'rolled-back');
    expect(IMPORT_KEYS.map(k => storage.getItem(k))).toEqual(count === 2 ? ['new-a', 'new-b'] : ['old-a', 'old-b']);
    expect(storage.getItem(IMPORT_JOURNAL_KEY)).toBeNull();
  });
  it('retains recovery journal when rollback fails; blocks both ordinary stores until recovery', () => {
    const storage = memory(['old-a', 'old-b']), write = storage.setItem;
    storage.setItem = (k, v) => { if (k === MULTISTAGE_KEY || (k === STORAGE_KEY && v === 'old-a')) throw new Error('device full'); write(k, v); };
    expect(() => commitUnifiedImport(storage, ['old-a', 'old-b'], ['new-a', 'new-b'])).toThrow('恢复记录已保留');
    expect(storage.getItem(IMPORT_JOURNAL_KEY)).not.toBeNull();
    expect(() => persistWorkspace(storage, 'new-a', emptyWorkspace())).toThrow('未完成');
    expect(() => persistMultiStage(storage, 'old-b', emptyMultiStageWorkspace())).toThrow('未完成');
    storage.setItem = write; expect(recoverUnifiedImport(storage)).toBe('rolled-back'); expect(storage.getItem(STORAGE_KEY)).toBe('old-a');
  });
  it('refuses recovery if an unrelated update changed one of the protected keys', () => {
    const storage = memory(['outside-change', 'old-b']); storage.setItem(IMPORT_JOURNAL_KEY, JSON.stringify({ version: 1, before: ['old-a', 'old-b'], after: ['new-a', 'new-b'] }));
    expect(() => recoverUnifiedImport(storage)).toThrow('额外变化'); expect(storage.getItem(STORAGE_KEY)).toBe('outside-change');
  });
  it.each([0, 1])('retains the journal and external bytes when another writer intervenes after key %i', index => {
    const storage = memory(['old-a', 'old-b']), write = storage.setItem;
    storage.setItem = (key, value) => {
      write(key, value);
      if (key === IMPORT_KEYS[index]) write(IMPORT_KEYS[1]!, 'external');
    };
    expect(() => commitUnifiedImport(storage, ['old-a', 'old-b'], ['new-a', 'new-b'])).toThrow('恢复记录已保留');
    expect(storage.getItem(MULTISTAGE_KEY)).toBe('external');
    expect(() => assertNoImport(storage)).toThrow();
    expect(() => recoverUnifiedImport(storage)).toThrow('额外变化');
  });
  it('preserves absent keys and performs no writes when all incoming conflicts are skipped', () => {
    const s = empty(), storage = memory(); persistUnifiedBackup(storage, [null, null], s);
    expect(storage.getItem(STORAGE_KEY)).toBeNull(); expect(storage.getItem(MULTISTAGE_KEY)).toBeNull(); expect(storage.map.size).toBe(1);
  });
});
