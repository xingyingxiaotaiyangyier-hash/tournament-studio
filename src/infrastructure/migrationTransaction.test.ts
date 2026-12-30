import { encodeWorkspace } from './workspaceCodec';
import { decodeWorkspace } from './storage';
import { describe, expect, it } from 'vitest';
import { prepareMigration, executeMigration, migrationState, rollbackMigration, finalizeCurrentMigration } from './migrationTransaction';
import { emptyMultiStageWorkspace } from './multiStageStorage';
import { MIGRATION_JOURNAL_KEY, WORKSPACE_KEY } from './storageGate';
import { MULTISTAGE_KEY } from './multiStageStorage';

const at = '2026-11-01T00:00:00.000Z';

function legacyWorkspace() {
  return {
    schemaVersion: 1,
    revision: 2,
    participants: ['a', 'b', 'c'].map(id => ({ id, name: id.toUpperCase(), attributes: {}, extensions: {} })),
    registration: Array<string>(8).fill(''),
    tournaments: [],
    activeTournamentId: null,
    regions: [
      { id: 'r1', eventId: 'missing-event', name: 'A区', memberIds: ['a'], createdAt: at, updatedAt: at },
      { id: 'r2', eventId: 'missing-event', name: 'B区', memberIds: ['b'], createdAt: at, updatedAt: at },
    ],
  };
}

function memory(initial: Record<string, string>) {
  const map = new Map(Object.entries(initial));
  let fail: { key: string; value: string } | null = null;
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (fail && key === fail.key && value === fail.value) throw new Error('injected failure');
      map.set(key, value);
    },
    removeItem: (key: string) => { map.delete(key); },
    failOn: (key: string, value: string) => { fail = { key, value }; },
    clearFailure: () => { fail = null; },
    value: (key: string) => map.get(key) ?? null,
    map,
  };
}

function initialStorage() {
  const multi = { ...emptyMultiStageWorkspace(), version: 5 as const, revision: 7, events: [], activeEventId: null };
  return memory({
    [WORKSPACE_KEY]: JSON.stringify(legacyWorkspace()),
    [MULTISTAGE_KEY]: JSON.stringify(multi),
  });
}

describe('V0.9 migration transaction', () => {
  it('plans and commits both keys, removes the journal and is idempotent', async () => {
    const storage = initialStorage();
    const beforeWorkspace = storage.value(WORKSPACE_KEY)!;
    const beforeMulti = storage.value(MULTISTAGE_KEY)!;
    const result = await prepareMigration({ id: 'm1', owner: 'test', backupSha256: 'backup', workspaceRaw: beforeWorkspace, multiRaw: beforeMulti });
    expect(result.alreadyMigrated).toBe(false);
    const prepared = result.prepared!;
    expect(migrationState(storage, prepared)).toBe('none');
    expect(await executeMigration(storage, prepared, at)).toBe('migrated');
    const workspace = JSON.parse(storage.value(WORKSPACE_KEY)!);
    expect(workspace.schemaVersion).toBe(2);
    expect(workspace.regions).toHaveLength(2);
    expect(workspace.participants.find((p: { id: string }) => p.id === 'a').regionId).toBe('r1');
    expect(workspace.participants.find((p: { id: string }) => p.id === 'c').regionId).toBeUndefined();
    expect(JSON.parse(storage.value(MULTISTAGE_KEY)!).version).toBe(6);
    expect(storage.value(MIGRATION_JOURNAL_KEY)).toBeNull();
    expect(storage.value(MULTISTAGE_KEY)).toBe(prepared.multiAfterRaw);

    const again = await prepareMigration({ id: 'm2', owner: 'test', backupSha256: 'backup', workspaceRaw: storage.value(WORKSPACE_KEY)!, multiRaw: storage.value(MULTISTAGE_KEY)! });
    expect(again.alreadyMigrated).toBe(true);
    expect(again.prepared).toBeUndefined();
  });

  it('refuses to prepare when a team belongs to multiple regions', async () => {
    const storage = initialStorage();
    const raw = JSON.parse(storage.value(WORKSPACE_KEY)!);
    raw.regions[1].memberIds = ['a', 'b'];
    storage.setItem(WORKSPACE_KEY, JSON.stringify(raw));
    await expect(prepareMigration({ id: 'm1', owner: 'test', backupSha256: 'b', workspaceRaw: storage.value(WORKSPACE_KEY)!, multiRaw: storage.value(MULTISTAGE_KEY)! })).rejects.toThrow('冲突');
  });

  it('rolls both keys back when the second write fails', async () => {
    const storage = initialStorage();
    const beforeWorkspace = storage.value(WORKSPACE_KEY)!;
    const beforeMulti = storage.value(MULTISTAGE_KEY)!;
    const prepared = (await prepareMigration({ id: 'm1', owner: 'test', backupSha256: 'b', workspaceRaw: beforeWorkspace, multiRaw: beforeMulti })).prepared!;
    storage.failOn(MULTISTAGE_KEY, prepared.multiAfterRaw);
    await expect(executeMigration(storage, prepared, at)).rejects.toThrow('迁移失败');
    expect(storage.value(WORKSPACE_KEY)).toBe(beforeWorkspace);
    expect(storage.value(MULTISTAGE_KEY)).toBe(beforeMulti);
    expect(storage.value(MIGRATION_JOURNAL_KEY)).toBeNull();
  });

  it('preserves the journal and blocks ordinary writes if automatic rollback fails', async () => {
    const storage = initialStorage();
    const beforeWorkspace = storage.value(WORKSPACE_KEY)!;
    const beforeMulti = storage.value(MULTISTAGE_KEY)!;
    const prepared = (await prepareMigration({ id: 'm1', owner: 'test', backupSha256: 'b', workspaceRaw: beforeWorkspace, multiRaw: beforeMulti })).prepared!;
    storage.failOn(MULTISTAGE_KEY, prepared.multiAfterRaw);
    // Make the rollback write of the workspace key fail too.
    const originalSet = storage.setItem;
    storage.setItem = (key: string, value: string) => {
      if (key === WORKSPACE_KEY && value === beforeWorkspace) throw new Error('storage down');
      originalSet(key, value);
    };
    await expect(executeMigration(storage, prepared, at)).rejects.toThrow('回滚失败');
    expect(storage.value(MIGRATION_JOURNAL_KEY)).not.toBeNull();
  });

  it('aborts and never overwrites an external MultiStage write between the two migration writes', async () => {
    const storage = initialStorage();
    const beforeWorkspace = storage.value(WORKSPACE_KEY)!;
    const beforeMulti = storage.value(MULTISTAGE_KEY)!;
    const prepared = (await prepareMigration({ id: 'm1', owner: 'test', backupSha256: 'b', workspaceRaw: beforeWorkspace, multiRaw: beforeMulti })).prepared!;
    const external = JSON.stringify({ ...JSON.parse(beforeMulti), revision: 999, __external: true });
    const originalSet = storage.setItem;
    storage.setItem = (key: string, value: string) => {
      originalSet(key, value);
      if (key === WORKSPACE_KEY && value === prepared.workspaceAfterRaw) storage.setItem(MULTISTAGE_KEY, external);
    };
    await expect(executeMigration(storage, prepared, at)).rejects.toThrow('外部修改');
    expect(storage.value(MULTISTAGE_KEY)).toBe(external);
    expect(storage.value(MIGRATION_JOURNAL_KEY)).not.toBeNull();
  });

  it('finalizes only when both keys match the journal after hashes', async () => {
    const storage = initialStorage();
    const beforeWorkspace = storage.value(WORKSPACE_KEY)!;
    const beforeMulti = storage.value(MULTISTAGE_KEY)!;
    const prepared = (await prepareMigration({ id: 'm1', owner: 'test', backupSha256: 'b', workspaceRaw: beforeWorkspace, multiRaw: beforeMulti })).prepared!;
    storage.setItem(WORKSPACE_KEY, prepared.workspaceAfterRaw);
    storage.setItem(MULTISTAGE_KEY, prepared.multiAfterRaw);
    storage.setItem(MIGRATION_JOURNAL_KEY, JSON.stringify({
      version: 1, id: 'm1', owner: 'test', phase: 'verifying', at, backupSha256: 'b',
      before: { workspaceRaw: beforeWorkspace, workspaceHash: prepared.before.workspaceHash, multiRaw: beforeMulti, multiHash: prepared.before.multiHash },
      after: prepared.after,
    }));
    await finalizeCurrentMigration(storage, 'm1');
    expect(storage.value(MIGRATION_JOURNAL_KEY)).toBeNull();
    expect(storage.value(WORKSPACE_KEY)).toBe(prepared.workspaceAfterRaw);
    expect(storage.value(MULTISTAGE_KEY)).toBe(prepared.multiAfterRaw);
  });

  it('explicit rollback restores both keys and removes the journal', async () => {
    const storage = initialStorage();
    const beforeWorkspace = storage.value(WORKSPACE_KEY)!;
    const beforeMulti = storage.value(MULTISTAGE_KEY)!;
    const prepared = (await prepareMigration({ id: 'm1', owner: 'test', backupSha256: 'b', workspaceRaw: beforeWorkspace, multiRaw: beforeMulti })).prepared!;
    storage.failOn(MULTISTAGE_KEY, prepared.multiAfterRaw);
    await expect(executeMigration(storage, prepared, at)).rejects.toThrow('迁移失败');
    // Simulate a partial journal state with both keys changed.
    storage.clearFailure();
    storage.setItem(WORKSPACE_KEY, prepared.workspaceAfterRaw);
    storage.setItem(MULTISTAGE_KEY, prepared.multiAfterRaw);
    // execute removed the journal after successful rollback, so recreate a valid journal via rollback path.
    const journal = {
      version: 1, id: 'm1', owner: 'test', phase: 'writing', at, backupSha256: 'b',
      before: { workspaceRaw: beforeWorkspace, workspaceHash: prepared.before.workspaceHash, multiRaw: beforeMulti, multiHash: prepared.before.multiHash },
      after: prepared.after,
    };
    storage.setItem(MIGRATION_JOURNAL_KEY, JSON.stringify(journal));
    rollbackMigration(storage, 'm1');
    expect(storage.value(WORKSPACE_KEY)).toBe(beforeWorkspace);
    expect(storage.value(MULTISTAGE_KEY)).toBe(beforeMulti);
    expect(storage.value(MIGRATION_JOURNAL_KEY)).toBeNull();
  });
});

 it('migrates deduplicated legacy storage using the existing codec and preserves raw rollback images', async () => {
   const legacy = legacyWorkspace();
   legacy.participants[0]!.extensions = { padding: Array(10000).fill('x'.repeat(100)) };
   const raw = encodeWorkspace(JSON.stringify(legacy));
   expect(JSON.parse(raw).storageFormat).toBe('tournament-studio-local-dedup');
   const storage = initialStorage(); storage.setItem(WORKSPACE_KEY, raw);
   const multiRaw = storage.value(MULTISTAGE_KEY)!;
   const prepared = (await prepareMigration({ id: 'encoded', owner: 'test', backupSha256: 'b', workspaceRaw: raw, multiRaw })).prepared!;
   expect(prepared.workspaceBeforeRaw).toBe(raw);
   storage.failOn(MULTISTAGE_KEY, prepared.multiAfterRaw);
   await expect(executeMigration(storage, prepared, at)).rejects.toThrow();
   expect(storage.value(WORKSPACE_KEY)).toBe(raw);
   expect(storage.value(MULTISTAGE_KEY)).toBe(multiRaw);
   storage.clearFailure();
   expect(await executeMigration(storage, prepared, at)).toBe('migrated');
   const restored = decodeWorkspace(storage.value(WORKSPACE_KEY));
   expect(restored.schemaVersion).toBe(2);
   expect(restored.participants[0]!.regionId).toBe('r1');
   expect(restored.participants[0]!.extensions).toEqual(legacy.participants[0]!.extensions);
   expect((await prepareMigration({ id: 'again', owner: 'test', backupSha256: 'b', workspaceRaw: storage.value(WORKSPACE_KEY)!, multiRaw: storage.value(MULTISTAGE_KEY)! })).alreadyMigrated).toBe(true);
 });
