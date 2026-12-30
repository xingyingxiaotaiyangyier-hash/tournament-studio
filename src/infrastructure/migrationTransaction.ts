import { decodeWorkspace } from './storage';
import { decodeStoredWorkspace } from './workspaceCodec';
import { decodeMultiStageWorkspace, MULTISTAGE_KEY } from './multiStageStorage';
import { planWorkspaceMigration, type WorkspaceMigrationPlan } from '../application/regionMigration';
import {
  MIGRATION_JOURNAL_KEY, WORKSPACE_KEY, guardedRemove, guardedSet,
  readMigrationJournal, type GateStorage, type MigrationJournalShape,
} from './storageGate';

export async function sha256Hex(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

export interface PreparedMigration {
  id: string;
  owner: string;
  backupSha256: string;
  workspaceBeforeRaw: string;
  workspaceAfterRaw: string;
  multiBeforeRaw: string;
  multiAfterRaw: string;
  before: { workspaceHash: string; multiHash: string };
  after: { workspaceHash: string; multiHash: string };
  plan: WorkspaceMigrationPlan;
}

export type MigrationState = 'none' | 'before' | 'after' | 'partial' | 'unknown';

function parseMulti(raw: string) {
  return decodeMultiStageWorkspace(raw);
}

function sameJson(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

/** Builds everything in memory; never writes. */
export async function prepareMigration(input: { id: string; owner: string; backupSha256: string; workspaceRaw: string; multiRaw: string }): Promise<{ alreadyMigrated: boolean; prepared?: PreparedMigration }> {
  const workspaceObject = JSON.parse(decodeStoredWorkspace(input.workspaceRaw)) as unknown;
  const multiBefore = parseMulti(input.multiRaw);
  const plan = planWorkspaceMigration(workspaceObject);
  if (plan.conflicts.length) throw new Error(`迁移冲突，未写入：${plan.conflicts.map(item => item.message).join(' ')}`);
  if (plan.alreadyMigrated) {
    if (multiBefore.version >= 6) return { alreadyMigrated: true };
    throw new Error('Workspace 已是 schema 2，但多阶段存档不是 version 6；状态不明，禁止迁移。');
  }
  if (multiBefore.version >= 6) throw new Error('多阶段存档已是 version 6 或更新，但 Workspace 仍是 schema 1；状态不明，禁止迁移。');
  if (!plan.state) throw new Error('迁移未生成工作区。');
  const workspaceAfterRaw = JSON.stringify(plan.state);
  decodeWorkspace(workspaceAfterRaw);

  const multiAfter = { ...structuredClone(multiBefore), version: 6 as const };
  const multiAfterRaw = JSON.stringify(decodeMultiStageWorkspace(JSON.stringify(multiAfter)));
  if (!sameJson(multiBefore.events, multiAfter.events)) throw new Error('多阶段赛事数据在迁移准备阶段发生变化，未写入。');

  const before = { workspaceHash: await sha256Hex(input.workspaceRaw), multiHash: await sha256Hex(input.multiRaw) };
  const after = { workspaceHash: await sha256Hex(workspaceAfterRaw), multiHash: await sha256Hex(multiAfterRaw) };
  return {
    alreadyMigrated: false,
    prepared: {
      id: input.id, owner: input.owner, backupSha256: input.backupSha256,
      workspaceBeforeRaw: input.workspaceRaw, workspaceAfterRaw,
      multiBeforeRaw: input.multiRaw, multiAfterRaw,
      before, after, plan,
    },
  };
}

function journal(p: PreparedMigration, phase: MigrationJournalShape['phase'], at: string): MigrationJournalShape {
  return {
    version: 1, id: p.id, owner: p.owner, phase, at, backupSha256: p.backupSha256,
    before: {
      workspaceRaw: p.workspaceBeforeRaw, workspaceHash: p.before.workspaceHash,
      multiRaw: p.multiBeforeRaw, multiHash: p.before.multiHash,
    },
    after: { workspaceHash: p.after.workspaceHash, multiHash: p.after.multiHash },
  };
}

function current(storage: GateStorage): { workspace: string | null; multi: string | null } {
  return { workspace: storage.getItem(WORKSPACE_KEY), multi: storage.getItem(MULTISTAGE_KEY) };
}

/** Executes a prepared migration with a durable journal and compensating rollback. */
export async function executeMigration(storage: GateStorage, p: PreparedMigration, at = new Date().toISOString()): Promise<'migrated' | 'already-migrated'> {
  const now = current(storage);
  if (now.workspace !== p.workspaceBeforeRaw || now.multi !== p.multiBeforeRaw) throw new Error('正式存档在迁移准备后发生变化，未写入。');
  const first = journal(p, 'prepared', at);
  guardedSet(storage, MIGRATION_JOURNAL_KEY, JSON.stringify(first), { kind: 'migration', id: p.id });
  try {
    const again = current(storage);
    if (again.workspace !== p.workspaceBeforeRaw || again.multi !== p.multiBeforeRaw) throw new Error('迁移期间正式存档被外部修改。');
    guardedSet(storage, WORKSPACE_KEY, p.workspaceAfterRaw, { kind: 'migration', id: p.id });
    // The two localStorage keys are not atomic. Re-check the second key immediately
    // before writing it so an old tab cannot be silently overwritten between writes.
    const beforeSecond = current(storage);
    if (beforeSecond.workspace !== p.workspaceAfterRaw || beforeSecond.multi !== p.multiBeforeRaw) {
      throw new Error('迁移期间正式存档被外部修改。');
    }
    guardedSet(storage, MULTISTAGE_KEY, p.multiAfterRaw, { kind: 'migration', id: p.id });
    const done = current(storage);
    if (done.workspace !== p.workspaceAfterRaw || done.multi !== p.multiAfterRaw) throw new Error('迁移写入后的哈希校验失败。');
    decodeWorkspace(p.workspaceAfterRaw);
    decodeMultiStageWorkspace(p.multiAfterRaw);
    guardedRemove(storage, MIGRATION_JOURNAL_KEY, { kind: 'migration-recovery', id: p.id });
    return 'migrated';
  } catch (error) {
    // A journal write failure happens before any formal data change; only roll
    // back when a journal actually exists.
    if (!readMigrationJournal(storage)) throw error;
    const now2 = current(storage);
    const knownWorkspace = now2.workspace === p.workspaceBeforeRaw || now2.workspace === p.workspaceAfterRaw;
    const knownMulti = now2.multi === p.multiBeforeRaw || now2.multi === p.multiAfterRaw;
    if (!knownWorkspace || !knownMulti) {
      throw new Error('迁移期间检测到外部修改；已保留迁移日志并暂停写入，未覆盖外部数据。');
    }
    try { rollbackMigration(storage, p.id); }
    catch { throw new Error('迁移未完成且自动回滚失败；迁移日志已保留，所有正式写入已暂停。'); }
    throw new Error(`迁移失败，已恢复迁移前数据：${error instanceof Error ? error.message : '存储失败'}`);
  }
}

/** Raw-state classification. `after` requires the prepared plan because the journal stores hashes only. */
export function migrationState(storage: GateStorage, prepared?: PreparedMigration): MigrationState {
  const record = readMigrationJournal(storage);
  if (!record) return 'none';
  const now = current(storage);
  if (now.workspace === record.before.workspaceRaw && now.multi === record.before.multiRaw) return 'before';
  if (prepared && now.workspace === prepared.workspaceAfterRaw && now.multi === prepared.multiAfterRaw) return 'after';
  if (now.workspace === record.before.workspaceRaw || now.workspace === prepared?.workspaceAfterRaw) return 'partial';
  return 'unknown';
}

/** Safe rollback for the recovery UI: refuses to overwrite a state that is neither before nor after. */
export async function rollbackCurrentMigration(storage: GateStorage, id: string): Promise<void> {
  const record = readMigrationJournal(storage);
  if (!record || record.id !== id) throw new Error('迁移日志不存在或编号不匹配。');
  const workspaceRaw = storage.getItem(WORKSPACE_KEY);
  const multiRaw = storage.getItem(MULTISTAGE_KEY);
  const workspaceKnown = workspaceRaw === record.before.workspaceRaw
    || (workspaceRaw !== null && await sha256Hex(workspaceRaw) === record.after.workspaceHash);
  const multiKnown = multiRaw === record.before.multiRaw
    || (multiRaw !== null && await sha256Hex(multiRaw) === record.after.multiHash);
  if (!workspaceKnown || !multiKnown) throw new Error('当前存档不在迁移日志的 before/after 状态，状态不明，禁止回滚。');
  rollbackMigration(storage, id);
}

/** Explicit rollback to the journal's before state. Keeps the journal until both keys are restored. */
export function rollbackMigration(storage: GateStorage, id: string): void {
  const record = readMigrationJournal(storage);
  if (!record || record.id !== id) throw new Error('迁移日志不存在或编号不匹配。');
  const before = record.before;
  if (storage.getItem(WORKSPACE_KEY) !== before.workspaceRaw) {
    guardedSet(storage, WORKSPACE_KEY, before.workspaceRaw, { kind: 'migration-recovery', id });
  }
  if (storage.getItem(MULTISTAGE_KEY) !== before.multiRaw) {
    guardedSet(storage, MULTISTAGE_KEY, before.multiRaw, { kind: 'migration-recovery', id });
  }
  if (storage.getItem(WORKSPACE_KEY) !== before.workspaceRaw || storage.getItem(MULTISTAGE_KEY) !== before.multiRaw) {
    throw new Error('迁移回滚后哈希不一致，迁移日志保留。');
  }
  guardedRemove(storage, MIGRATION_JOURNAL_KEY, { kind: 'migration-recovery', id });
}

/** Finalize an interrupted migration only when both keys match the journal's after hashes. */
export async function finalizeCurrentMigration(storage: GateStorage, id: string): Promise<void> {
  const record = readMigrationJournal(storage);
  if (!record || record.id !== id) throw new Error('迁移日志不存在或编号不匹配。');
  const workspaceRaw = storage.getItem(WORKSPACE_KEY);
  const multiRaw = storage.getItem(MULTISTAGE_KEY);
  if (workspaceRaw === null || multiRaw === null) throw new Error('迁移日志存在，但正式存档不完整，不能确认完成。');
  const workspace = decodeWorkspace(workspaceRaw);
  const multi = decodeMultiStageWorkspace(multiRaw);
  if (workspace.schemaVersion !== 2 || multi.version < 6) throw new Error('当前存档尚未同时达到 schema 2 / version 6，不能确认完成。');
  if (await sha256Hex(workspaceRaw) !== record.after.workspaceHash || await sha256Hex(multiRaw) !== record.after.multiHash) {
    throw new Error('当前存档与迁移日志的 after 哈希不一致，状态不明，禁止确认完成。');
  }
  guardedRemove(storage, MIGRATION_JOURNAL_KEY, { kind: 'migration-recovery', id });
}

/** Finalize only when both keys equal the journal's after state and decode successfully. */
export function finalizeMigration(storage: GateStorage, id: string, prepared: PreparedMigration): void {
  const record = readMigrationJournal(storage);
  if (!record || record.id !== id) throw new Error('迁移日志不存在或编号不匹配。');
  if (storage.getItem(WORKSPACE_KEY) !== prepared.workspaceAfterRaw || storage.getItem(MULTISTAGE_KEY) !== prepared.multiAfterRaw) {
    throw new Error('当前存档不在迁移后的完整状态，不能确认完成。');
  }
  decodeWorkspace(prepared.workspaceAfterRaw);
  decodeMultiStageWorkspace(prepared.multiAfterRaw);
  guardedRemove(storage, MIGRATION_JOURNAL_KEY, { kind: 'migration-recovery', id });
}
