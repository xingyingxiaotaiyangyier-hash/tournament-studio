import { decodeWorkspace } from './storage';
import { decodeMultiStageWorkspace, MULTISTAGE_KEY } from './multiStageStorage';
import { encodeWorkspace } from './workspaceCodec';
import {
  TEAM_DELETION_JOURNAL_KEY, WORKSPACE_KEY, assertWriteAllowed, guardedRemove, guardedSet,
  readMigrationJournal, readTeamDeletionJournal, type GateStorage, type TeamDeletionJournalShape,
} from './storageGate';
import { sha256Hex } from './migrationTransaction';
import { lockAndDeleteTeam, planTeamDeletion } from '../application/teamDeletion';
import { assertLockedSwissPreserved, assertLockedTournamentsPreserved } from '../application/eventLock';
import type { Workspace } from '../domain/models';
import type { MultiStageWorkspace } from '../domain/swissEvent';

function hashOrNull(raw: string | null): Promise<string | null> {
  return raw === null ? Promise.resolve(null) : sha256Hex(raw);
}

function restoreRaw(storage: GateStorage, key: string, raw: string | null, id: string): void {
  if (raw === null) guardedRemove(storage, key, { kind: 'team-deletion-recovery', id });
  else guardedSet(storage, key, raw, { kind: 'team-deletion-recovery', id });
}

/**
 * Recover a crash-interrupted team deletion. Rollback is preferred unless both
 * keys are already exactly the after image; the operation is all-or-nothing.
 */
export function recoverPendingTeamDeletion(storage: GateStorage): boolean {
  const journal = readTeamDeletionJournal(storage);
  if (!journal) return false;
  const workspaceRaw = storage.getItem(WORKSPACE_KEY);
  const multiRaw = storage.getItem(MULTISTAGE_KEY);
  const workspaceKnown = workspaceRaw === journal.before.workspaceRaw || workspaceRaw === journal.after.workspaceRaw;
  const multiKnown = multiRaw === journal.before.multiRaw || multiRaw === journal.after.multiRaw;
  if (!workspaceKnown || !multiKnown) throw new Error('战队删除事务状态不明，已暂停写入并保留原日志。');
  if (workspaceRaw === journal.after.workspaceRaw && multiRaw === journal.after.multiRaw) {
    guardedRemove(storage, TEAM_DELETION_JOURNAL_KEY, { kind: 'team-deletion-recovery', id: journal.id });
    return true;
  }
  restoreRaw(storage, WORKSPACE_KEY, journal.before.workspaceRaw, journal.id);
  restoreRaw(storage, MULTISTAGE_KEY, journal.before.multiRaw, journal.id);
  guardedRemove(storage, TEAM_DELETION_JOURNAL_KEY, { kind: 'team-deletion-recovery', id: journal.id });
  return true;
}

export interface TeamDeletionTransactionResult { workspace: Workspace; multi: MultiStageWorkspace }

/**
 * Atomically lock all complete related events and delete the global profile.
 * A journal + two-key rollback guarantees no partial lock/delete state.
 */
export async function deleteTeamWithLock(
  storage: GateStorage,
  participantId: string,
  at: string,
  expected?: { workspaceRaw: string | null; multiRaw: string | null },
): Promise<TeamDeletionTransactionResult> {
  recoverPendingTeamDeletion(storage);
  assertWriteAllowed(storage);
  const beforeWorkspaceRaw = storage.getItem(WORKSPACE_KEY);
  const beforeMultiRaw = storage.getItem(MULTISTAGE_KEY);
  if (expected && (expected.workspaceRaw !== beforeWorkspaceRaw || expected.multiRaw !== beforeMultiRaw)) {
    throw new Error('存档已变化，请刷新后重新确认删除。');
  }
  const workspace = decodeWorkspace(beforeWorkspaceRaw);
  const multi = decodeMultiStageWorkspace(beforeMultiRaw);
  const plan = planTeamDeletion(workspace, multi, participantId);
  if (plan.blocked.length) {
    throw new Error(`该战队仍有未完成赛事，不能删除：${plan.blocked.map(ref => `「${ref.name}」`).join('、')}。`);
  }
  const prepared = lockAndDeleteTeam(workspace, multi, participantId, at);
  const nextWorkspace = { ...prepared.workspace, revision: prepared.workspace.revision + 1 };
  const nextMulti = { ...prepared.multi, revision: prepared.multi.revision + 1 };
  assertLockedTournamentsPreserved(workspace, nextWorkspace);
  assertLockedSwissPreserved(multi, nextMulti);
  const nextWorkspaceRaw = encodeWorkspace(JSON.stringify(nextWorkspace));
  const nextMultiRaw = encodeWorkspace(JSON.stringify(nextMulti));
  decodeWorkspace(nextWorkspaceRaw);
  decodeMultiStageWorkspace(nextMultiRaw);

  const before = {
    workspaceRaw: beforeWorkspaceRaw, workspaceHash: await hashOrNull(beforeWorkspaceRaw),
    multiRaw: beforeMultiRaw, multiHash: await hashOrNull(beforeMultiRaw),
  };
  const after = {
    workspaceRaw: nextWorkspaceRaw, workspaceHash: await sha256Hex(nextWorkspaceRaw),
    multiRaw: nextMultiRaw, multiHash: await sha256Hex(nextMultiRaw),
  };
  const id = crypto.randomUUID();
  const journal: TeamDeletionJournalShape = {
    version: 1, id, at, participantId, phase: 'writing',
    before: { ...before },
    after: { ...after },
  };
  if (readMigrationJournal(storage)) throw new Error('存在未完成的 V0.9 迁移，不能删除战队。');
  if (storage.getItem(WORKSPACE_KEY) !== beforeWorkspaceRaw || storage.getItem(MULTISTAGE_KEY) !== beforeMultiRaw) {
    throw new Error('存档已变化，请刷新后重新确认删除。');
  }
  guardedSet(storage, TEAM_DELETION_JOURNAL_KEY, JSON.stringify(journal), { kind: 'team-deletion', id });
  try {
    guardedSet(storage, WORKSPACE_KEY, nextWorkspaceRaw, { kind: 'team-deletion', id });
    if (storage.getItem(WORKSPACE_KEY) !== nextWorkspaceRaw || storage.getItem(MULTISTAGE_KEY) !== beforeMultiRaw) {
      throw new Error('战队删除期间存档被外部修改。');
    }
    guardedSet(storage, MULTISTAGE_KEY, nextMultiRaw, { kind: 'team-deletion', id });
    if (storage.getItem(WORKSPACE_KEY) !== nextWorkspaceRaw || storage.getItem(MULTISTAGE_KEY) !== nextMultiRaw) {
      throw new Error('写入后校验失败。');
    }
    guardedRemove(storage, TEAM_DELETION_JOURNAL_KEY, { kind: 'team-deletion-recovery', id });
    return { workspace: nextWorkspace, multi: nextMulti };
  } catch (error) {
    // Inspect BOTH keys before restoring either: never overwrite an external update.
    const currentWorkspace = storage.getItem(WORKSPACE_KEY);
    const currentMulti = storage.getItem(MULTISTAGE_KEY);
    if ((currentWorkspace !== before.workspaceRaw && currentWorkspace !== after.workspaceRaw)
      || (currentMulti !== before.multiRaw && currentMulti !== after.multiRaw)) {
      throw new Error('战队删除期间检测到外部修改，未覆盖当前数据；事务日志已保留，普通写入已暂停，等待安全恢复。');
    }
    try {
      restoreRaw(storage, WORKSPACE_KEY, before.workspaceRaw, id);
      restoreRaw(storage, MULTISTAGE_KEY, before.multiRaw, id);
      guardedRemove(storage, TEAM_DELETION_JOURNAL_KEY, { kind: 'team-deletion-recovery', id });
    } catch {
      throw new Error('战队删除失败，且自动恢复未完成；请刷新页面，系统将从事务日志恢复。');
    }
    throw error;
  }
}
