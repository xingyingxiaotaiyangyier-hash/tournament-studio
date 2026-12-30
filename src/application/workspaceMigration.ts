import { readMigrationJournal, type GateStorage } from '../infrastructure/storageGate';
import { prepareMigration, executeMigration, sha256Hex } from '../infrastructure/migrationTransaction';
import { withExclusiveMigrationLock } from './pagePresence';
import { MULTISTAGE_KEY } from '../infrastructure/multiStageStorage';
import { STORAGE_KEY } from '../infrastructure/storage';

/**
 * Explicit V0.9 migration entry. It is never called during load and never runs
 * if a journal or another live page could own the formal save.
 */
export async function runWorkspaceMigration(storage: GateStorage, backupSha256: string): Promise<'migrated' | 'already-migrated'> {
  if (readMigrationJournal(storage)) throw new Error('存在未完成的迁移日志；请先恢复或确认迁移状态。');
  return withExclusiveMigrationLock(async () => {
    const workspaceRaw = storage.getItem(STORAGE_KEY);
    const multiRaw = storage.getItem(MULTISTAGE_KEY);
    if (workspaceRaw === null || multiRaw === null) throw new Error('缺少正式 Workspace 或多阶段存档，不能迁移。');
    const prepared = await prepareMigration({
      id: crypto.randomUUID(),
      owner: `v0.9:${Date.now()}`,
      backupSha256,
      workspaceRaw,
      multiRaw,
    });
    if (prepared.alreadyMigrated) return 'already-migrated';
    return executeMigration(storage, prepared.prepared!);
  });
}

export async function fingerprint(raw: string): Promise<string> {
  return sha256Hex(raw);
}
