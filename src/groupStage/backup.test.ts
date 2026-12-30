import { describe, expect, it } from 'vitest';
import { fixture } from './testFixtures';
import { replayGroupStage } from './engine';
import { updateInternalGroupStage } from './registration';
import { exportUnifiedBackup, parseUnifiedBackup, mergeUnifiedBackup, persistUnifiedBackup } from '../infrastructure/unifiedBackup';
import { exportMultiStageBackup, parseMultiStageBackup } from '../infrastructure/multiStageBackup';
import { emptyWorkspace } from '../infrastructure/storage';
import { emptyMultiStageWorkspace, decodeMultiStageWorkspace, MULTISTAGE_KEY } from '../infrastructure/multiStageStorage';
import { prepareMigration } from '../infrastructure/migrationTransaction';
const at = '2026-11-04T01:00:00.000Z';
describe('internal stages in existing unified backups', () => {
  it('exports/imports identities, results, audit and undo commands with versioned old-reader rejection', () => {
    const f = fixture({ mode: 'bo', bestOf: 3 });
    const state = updateInternalGroupStage(f.multi, f.stage.id, 0, { type: 'simulate', matchId: 'A-1', seed: 42, at });
    const raw = exportUnifiedBackup(f.workspace, state), incoming = parseUnifiedBackup(raw);
    expect(JSON.parse(raw).version).toBe(3); expect(incoming.multiStage).toEqual(state);
    expect(parseMultiStageBackup(exportMultiStageBackup(state))).toEqual(state);
    const empty = { legacy: emptyWorkspace(), multiStage: emptyMultiStageWorkspace() };
    const merged = mergeUnifiedBackup(empty, incoming, 'reject');
    expect(merged.added).toBe(1); expect(merged.addedStages).toBe(1);
    const map = new Map<string, string>(); const storage = { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => { map.set(k, v); }, removeItem: (k: string) => { map.delete(k); } };
    persistUnifiedBackup(storage, [null, null], merged);
    const restored = decodeMultiStageWorkspace(map.get(MULTISTAGE_KEY)!);
    expect(replayGroupStage(restored.groupStages![0]!)).toEqual(replayGroupStage(state.groupStages![0]!));
    const undo = updateInternalGroupStage(restored, f.stage.id, 1, { type: 'undo', targetAction: 0, at, actor: '测试', reason: '恢复后撤销' });
    expect(replayGroupStage(undo.groupStages![0]!).tournament.matches[0]!.result).toBeNull();
    const bad = JSON.parse(raw); bad.version = 2;
    expect(() => parseUnifiedBackup(JSON.stringify(bad))).toThrow('版本3');
  });
  it('keeps local stages on conflicts and never grafts incoming children onto a skipped parent', () => {
    const f = fixture(), incoming = parseUnifiedBackup(exportUnifiedBackup(f.workspace, f.multi));
    const current = { legacy: f.workspace, multiStage: { ...f.multi, groupStages: [] } };
    expect(() => mergeUnifiedBackup(current, incoming, 'reject')).toThrow('冲突');
    const kept = mergeUnifiedBackup(current, incoming, 'keep-local');
    expect(kept.multiStage.groupStages).toEqual([]); expect(kept.addedStages).toBe(0);
    expect(mergeUnifiedBackup({ legacy: f.workspace, multiStage: f.multi }, incoming, 'keep-local').multiStage).toEqual(f.multi);
  });
  it('preserves old empty V0.9 backup format and never reruns migration for a v7 workspace', async () => {
    const old = emptyMultiStageWorkspace(); const legacy = emptyWorkspace();
    expect(JSON.parse(exportUnifiedBackup(legacy, old)).version).toBe(2);
    expect(parseUnifiedBackup(exportUnifiedBackup(legacy, old))).toEqual({ legacy, multiStage: old });
    const f = fixture();
    expect(await prepareMigration({ id: 'unused', owner: 'test', backupSha256: 'unused', workspaceRaw: JSON.stringify(f.workspace), multiRaw: JSON.stringify(f.multi) })).toEqual({ alreadyMigrated: true });
  });
});
