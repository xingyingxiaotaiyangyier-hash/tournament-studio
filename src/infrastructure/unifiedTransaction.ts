/** Two existing keys, no storage migration. A durable undo journal guards imports. */
import { IMPORT_JOURNAL_KEY, guardedRemove, guardedSet, type GateStorage } from './storageGate';
export { IMPORT_JOURNAL_KEY } from './storageGate';
export const IMPORT_KEYS = ['tournament-studio.workspace.v1', 'tournament-studio.multistage.v1'] as const;
export type ImportStorage = GateStorage;
type Journal = { version: 1; before: [string | null, string | null]; after: [string | null, string | null] };
export function assertNoImport(storage: Pick<ImportStorage, 'getItem'>) {
  if (storage.getItem(IMPORT_JOURNAL_KEY) !== null) throw new Error('存在进行中或未完成的统一导入，已暂停写入；请使用“恢复未完成导入”。');
}
function readJournal(raw: string): Journal {
  const j = JSON.parse(raw) as Journal;
  if (!j || j.version !== 1 || Object.keys(j).sort().join() !== 'after,before,version'
    || !Array.isArray(j.before) || j.before.length !== 2 || j.before.some(v => v !== null && typeof v !== 'string')
    || !Array.isArray(j.after) || j.after.length !== 2 || j.after.some(v => v !== null && typeof v !== 'string')) throw new Error('导入恢复记录损坏，已保留原文并停止写入。');
  return j;
}
function restoreBefore(storage: ImportStorage, journal: Journal) {
  const values = IMPORT_KEYS.map(k => storage.getItem(k));
  if (values.some((v, i) => v !== journal.before[i] && v !== journal.after[i])) throw new Error('存档发生额外变化，不能自动回滚；请先导出恢复记录。');
  for (let i = 1; i >= 0; i--) {
    if (values[i] === journal.before[i]) continue;
    const permit = { kind: 'import-recovery' as const };
    if (journal.before[i] === null) guardedRemove(storage, IMPORT_KEYS[i]!, permit);
    else guardedSet(storage, IMPORT_KEYS[i]!, journal.before[i]!, permit);
  }
  guardedRemove(storage, IMPORT_JOURNAL_KEY, { kind: 'import-recovery' });
}
/** Explicit recovery only: never races a running import during ordinary loading. */
export function recoverUnifiedImport(storage: ImportStorage): 'none' | 'committed' | 'rolled-back' {
  const raw = storage.getItem(IMPORT_JOURNAL_KEY);
  if (raw === null) return 'none';
  const j = readJournal(raw);
  if (IMPORT_KEYS.every((k, i) => storage.getItem(k) === j.after[i])) { guardedRemove(storage, IMPORT_JOURNAL_KEY, { kind: 'import-recovery' }); return 'committed'; }
  restoreBefore(storage, j); return 'rolled-back';
}
export function commitUnifiedImport(storage: ImportStorage, before: Journal['before'], after: Journal['after']) {
  assertNoImport(storage);
  if (IMPORT_KEYS.some((k, i) => storage.getItem(k) !== before[i])) throw new Error('存档已变化，请重新选择文件并预览。');
  if (before.every((value, i) => value === after[i])) return;
  const journal: Journal = { version: 1, before, after };
  // If reserving recovery space fails, neither original key has been touched.
  guardedSet(storage, IMPORT_JOURNAL_KEY, JSON.stringify(journal), { kind: 'import' });
  try {
    if (IMPORT_KEYS.some((k, i) => storage.getItem(k) !== before[i])) throw new Error('存档已变化，停止导入。');
    for (let i = 0; i < IMPORT_KEYS.length; i++) if (before[i] !== after[i]) {
      if (after[i] === null) guardedRemove(storage, IMPORT_KEYS[i]!, { kind: 'import' }); else guardedSet(storage, IMPORT_KEYS[i]!, after[i]!, { kind: 'import' });
      if (IMPORT_KEYS.some((key, j) => storage.getItem(key) !== (j <= i ? after[j] : before[j]))) {
        throw new Error('统一导入期间存档发生额外变化。');
      }
    }
    guardedRemove(storage, IMPORT_JOURNAL_KEY, { kind: 'import' });
  } catch (error) {
    try { restoreBefore(storage, journal); }
    catch { throw new Error('统一导入未完成，自动回滚暂不可用。恢复记录已保留并暂停写入；请关闭其他窗口，导出恢复记录后点击恢复。'); }
    throw new Error(`统一导入失败，原存档已恢复：${error instanceof Error ? error.message : '存储不可用'}`);
  }
}
