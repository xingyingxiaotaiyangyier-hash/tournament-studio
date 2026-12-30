/**
 * Single gate for every production write to the two formal save keys.
 *
 * Ordinary edits and imports are refused while a migration journal exists.
 * Migration writes must present the exact migration id; recovery writes must
 * present the journal id as well. A malformed/unknown journal blocks all writes.
 */

import { assertCoreWriter, WRITE_LOCK } from './compatibility';
export const MIGRATION_JOURNAL_KEY = 'tournament-studio.migration.v1';
export const IMPORT_JOURNAL_KEY = 'tournament-studio.import-transaction.v1';
export const TEAM_DELETION_JOURNAL_KEY = 'tournament-studio.team-deletion.v1';
export const WORKSPACE_KEY = 'tournament-studio.workspace.v1';
export const MULTISTAGE_KEY = 'tournament-studio.multistage.v1';

export interface MigrationJournalShape {
  version: 1;
  id: string;
  owner: string;
  phase: 'prepared' | 'writing' | 'verifying';
  at: string;
  backupSha256: string;
  before: {
    workspaceRaw: string;
    workspaceHash: string;
    multiRaw: string;
    multiHash: string;
  };
  after: {
    workspaceHash: string;
    multiHash: string;
  };
}

export interface TeamDeletionJournalShape {
  version: 1;
  id: string;
  at: string;
  participantId: string;
  phase: 'writing' | 'verifying';
  before: { workspaceRaw: string | null; workspaceHash: string | null; multiRaw: string | null; multiHash: string | null };
  after: { workspaceRaw: string; workspaceHash: string; multiRaw: string; multiHash: string };
}

export type WritePermit =
  | { kind: 'normal' }
  | { kind: 'import' }
  | { kind: 'import-recovery' }
  | { kind: 'migration'; id: string }
  | { kind: 'migration-recovery'; id: string }
  | { kind: 'team-deletion'; id: string }
  | { kind: 'team-deletion-recovery'; id: string };

export interface WriteStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface GateStorage extends WriteStorage {
  removeItem(key: string): void;
}

export function readMigrationJournal(storage: Pick<WriteStorage, 'getItem'>): MigrationJournalShape | null {
  const raw = storage.getItem(MIGRATION_JOURNAL_KEY);
  if (raw === null) return null;
  try {
    const value = JSON.parse(raw) as unknown;
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('format');
    const journal = value as Record<string, unknown>;
    if (journal.version !== 1 || typeof journal.id !== 'string' || !journal.id
      || typeof journal.owner !== 'string' || typeof journal.at !== 'string' || !Number.isFinite(Date.parse(journal.at))
      || !['prepared', 'writing', 'verifying'].includes(String(journal.phase))
      || typeof journal.backupSha256 !== 'string'
      || !journal.before || typeof journal.before !== 'object'
      || !journal.after || typeof journal.after !== 'object') throw new Error('format');
    const before = journal.before as Record<string, unknown>;
    const after = journal.after as Record<string, unknown>;
    if (!['workspaceRaw', 'workspaceHash', 'multiRaw', 'multiHash'].every(key => typeof before[key] === 'string')
      || !['workspaceHash', 'multiHash'].every(key => typeof after[key] === 'string')) throw new Error('format');
    return journal as unknown as MigrationJournalShape;
  } catch {
    const error = new Error('迁移日志损坏或格式未知，已暂停所有正式存档写入。');
    (error as Error & { code?: string }).code = 'MIGRATION_JOURNAL_INVALID';
    throw error;
  }
}

export function migrationPending(storage: Pick<WriteStorage, 'getItem'>): boolean {
  return readMigrationJournal(storage) !== null;
}

export function readTeamDeletionJournal(storage: Pick<WriteStorage, 'getItem'>): TeamDeletionJournalShape | null {
  const raw = storage.getItem(TEAM_DELETION_JOURNAL_KEY);
  if (raw === null || raw === undefined) return null;
  try {
    const value = JSON.parse(raw) as unknown;
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('format');
    const journal = value as Record<string, unknown>;
    if (journal.version !== 1 || typeof journal.id !== 'string' || !journal.id
      || typeof journal.at !== 'string' || !Number.isFinite(Date.parse(journal.at))
      || typeof journal.participantId !== 'string' || !journal.participantId
      || !['writing', 'verifying'].includes(String(journal.phase))
      || !journal.before || typeof journal.before !== 'object'
      || !journal.after || typeof journal.after !== 'object') throw new Error('format');
    const before = journal.before as Record<string, unknown>;
    const after = journal.after as Record<string, unknown>;
    if (!['workspaceRaw', 'workspaceHash', 'multiRaw', 'multiHash'].every(key => before[key] === null || typeof before[key] === 'string')
      || !['workspaceRaw', 'multiRaw'].every(key => typeof after[key] === 'string')
      || !['workspaceHash', 'multiHash'].every(key => typeof after[key] === 'string')) throw new Error('format');
    return journal as unknown as TeamDeletionJournalShape;
  } catch {
    const error = new Error('战队删除事务日志损坏或格式未知，已暂停所有正式存档写入。');
    (error as Error & { code?: string }).code = 'TEAM_DELETION_JOURNAL_INVALID';
    throw error;
  }
}

export function teamDeletionPending(storage: Pick<WriteStorage, 'getItem'>): boolean {
  return readTeamDeletionJournal(storage) !== null;
}

export function assertWriteAllowed(storage: Pick<WriteStorage, 'getItem'>, permit: WritePermit = { kind: 'normal' }): void {
  const teamDeletion = readTeamDeletionJournal(storage);
  if (permit.kind === 'team-deletion' || permit.kind === 'team-deletion-recovery') {
    if (readMigrationJournal(storage)) throw new Error('存在未完成的 V0.9 迁移，不能执行战队删除。');
    if (storage.getItem(IMPORT_JOURNAL_KEY) !== null) throw new Error('存在未完成的统一导入，不能执行战队删除。');
    if (!teamDeletion) {
      if (permit.kind === 'team-deletion') return; // first journal write creates the record
      throw new Error('战队删除事务日志不存在，不能写入。');
    }
    if (teamDeletion.id !== permit.id) throw new Error('战队删除事务编号不匹配，已拒绝写入。');
    return;
  }
  if (teamDeletion) throw new Error('存在未完成的战队删除事务，已暂停正式存档写入；请刷新页面恢复。');
  const journal = readMigrationJournal(storage);
  if (permit.kind === 'migration' || permit.kind === 'migration-recovery') {
    if (!journal) {
      if (permit.kind === 'migration') return; // first journal write is allowed before the record exists
      throw new Error('迁移恢复日志不存在，不能写入。');
    }
    if (journal.id !== permit.id) throw new Error('迁移日志编号不匹配，已拒绝写入。');
    return;
  }
  if (journal) throw new Error('存在进行中或未完成的迁移，已暂停正式存档写入；请先恢复或完成迁移。');
  if (permit.kind !== 'import' && permit.kind !== 'import-recovery' && storage.getItem(IMPORT_JOURNAL_KEY) !== null) {
    throw new Error('存在未完成的统一导入，已暂停正式存档写入；请先恢复导入。');
  }
}

export function guardedSet(storage: WriteStorage, key: string, value: string, permit: WritePermit = { kind: 'normal' }): void {
  requireWritePort(storage);
  assertWriteAllowed(storage, permit);
  storage.setItem(key, value);
}

export function guardedRemove(storage: GateStorage, key: string, permit: WritePermit = { kind: 'normal' }): void {
  requireWritePort(storage);
  assertWriteAllowed(storage, permit);
  storage.removeItem(key);
}

function requireWritePort(storage: WriteStorage) {
  if (typeof Storage !== 'undefined' && storage instanceof Storage) throw new Error('浏览器存储必须通过共享写入锁操作。');
}

/** A single origin-wide lock covers both saves, their journals and recovery. */
export async function withBrowserWrite<T>(operation: (storage: GateStorage) => T | Promise<T>): Promise<T> {
  if (!globalThis.navigator?.locks) throw new Error('当前环境不支持 Web Locks，已停止写入。请使用支持该功能的浏览器及本地安全地址。');
  // Keep the legacy writer lock for interoperability. Do not queue two competing
  // compatible edits: the second renderer may still see its old Storage replica.
  return await navigator.locks.request(WRITE_LOCK + '-admission', {ifAvailable:true}, async admission => {
    if(!admission)throw new Error('其他窗口正在保存，当前操作未写入。请刷新核对后重试。');
    return await navigator.locks.request(WRITE_LOCK, { mode: 'exclusive' }, async () => {
    await assertCoreWriter();
    const { writeCore } = await import('./coreDatabase');
    return writeCore(operation);
    });
  });
}
