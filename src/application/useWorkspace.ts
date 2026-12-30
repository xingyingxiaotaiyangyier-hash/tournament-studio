import {LiveWorkspace} from '../infrastructure/liveWorkspace';
import { coreReader } from '../infrastructure/coreDatabase';
import { withBrowserWrite } from '../infrastructure/browserWrite';
import { useEffect, useRef, useState } from 'react';
import type { Workspace } from '../domain/models';
import { decodeWorkspace, emptyWorkspace, protectLegacy, needsExplicitMigration, validateWorkspaceState, STORAGE_KEY } from '../infrastructure/storage';
import { persistImport } from '../infrastructure/workspaceBackup';
import { WorkspaceCapacityError } from '../infrastructure/workspaceCodec';
import { assertNoImport, IMPORT_JOURNAL_KEY } from '../infrastructure/unifiedTransaction';
import { MIGRATION_JOURNAL_KEY, TEAM_DELETION_JOURNAL_KEY, migrationPending } from '../infrastructure/storageGate';
const live=new LiveWorkspace(STORAGE_KEY,decodeWorkspace);

function load() {
  try {
    if (coreReader.getItem(TEAM_DELETION_JOURNAL_KEY) !== null) throw new Error('战队删除事务尚未结束，请刷新后重试。');
    assertNoImport(coreReader);
    const raw = coreReader.getItem(STORAGE_KEY);
    const pending = migrationPending(coreReader),state=live.read(raw);
    return {
      state,
      raw,
      blocked: false,
      needsMigration: needsExplicitMigration(state),
      migrationPending: pending,
      error: pending ? '存在未完成或进行中的 V0.9 迁移，已暂停写入。' : '',
    };
  } catch (error) {
    return {
      state: emptyWorkspace(), raw: null, blocked: true, needsMigration: false, migrationPending: false,
      error: `无法读取本地存档，已停止写入，原数据不会被覆盖。${error instanceof Error ? error.message : ''}`,
    };
  }
}

import {reviewChange} from '../ecosystem/storage';
export function useWorkspace() {
  const [snapshot, setSnapshot] = useState(load);
  const current = useRef(snapshot);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [unsaved, setUnsaved] = useState<Workspace | null>(null);
  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key !== STORAGE_KEY && event.key !== IMPORT_JOURNAL_KEY && event.key !== MIGRATION_JOURNAL_KEY && event.key !== TEAM_DELETION_JOURNAL_KEY && event.key !== null) return;
      const fresh = load();
      current.current = fresh;
      setSnapshot(fresh);
      setMessage('已同步另一页面的更新，请重新核对未提交的输入。');
    };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, []);

  async function update(action: (state: Workspace) => Workspace, success: string): Promise<boolean> {
    setError('');
    let candidate: Workspace | null = null;
    try {
      const previous = current.current;
      if (previous.blocked) throw new Error(previous.error);
      if (previous.needsMigration) throw new Error('旧版工作区需要先执行 V0.9 迁移，普通操作未保存。');
      if (previous.migrationPending || migrationPending(coreReader)) throw new Error('存在未完成或进行中的 V0.9 迁移，普通操作未保存。');
      const next = { ...action(previous.state), revision: previous.state.revision + 1 };
      reviewChange(previous.state,next);
      candidate = next;
      const saved = await withBrowserWrite(port => live.save(port,previous.raw,next,validateWorkspaceState,protectLegacy));
      live.accept(saved);
      const fresh = { state: saved.state, raw:saved.raw, blocked: false, needsMigration: false, migrationPending: false, error: '' };
      current.current = fresh;
      setSnapshot(fresh);
      setUnsaved(null);
      setMessage(success);
      return true;
    } catch (failure) {
      if (failure instanceof WorkspaceCapacityError && candidate) setUnsaved(candidate);
      setMessage('');
      setError(`操作未保存：${failure instanceof Error ? failure.message : '本地存储不可用或空间不足。'}`);
      return false;
    }
  }
  async function importBackup(raw: string, expectedRaw: string | null): Promise<boolean> {
    try {
      if (current.current.blocked || current.current.migrationPending || current.current.raw !== expectedRaw) throw new Error('当前存档不可写或已变化，请重新核对。');
      const saved = await withBrowserWrite(port => persistImport(port, expectedRaw, raw));
      const fresh = { ...saved, blocked: false, needsMigration: false, migrationPending: false, error: '' };
      current.current = fresh; setSnapshot(fresh); setUnsaved(null); setError(''); setMessage('存档已导入，当前工作区已替换。');
      return true;
    } catch (error) { setMessage(''); setError(`导入未保存：${error instanceof Error ? error.message : '存储不可用。'}`); return false; }
  }
  return { state: snapshot.state, unsaved, blocked: snapshot.blocked, needsMigration: snapshot.needsMigration, migrationPending: snapshot.migrationPending,
    error: error || snapshot.error, message, update, importBackup,
    reload: () => { const fresh = load(); current.current = fresh; setSnapshot(fresh); setUnsaved(null); setError(''); setMessage(''); },
    rawSnapshot: () => current.current.raw,
    reportError: (value: string) => { setError(value); setMessage(''); } };
}

/** Stage only removals from the reviewed, immutable snapshot. Publish after commit. */
export function stageLegacyRemoval(port:import('../infrastructure/storageGate').WriteStorage,raw:string|null,w:Workspace,ids:ReadonlySet<string>){
 const tournaments=w.tournaments.filter(t=>!ids.has(t.id));
 if(tournaments.length===w.tournaments.length)return;
 if(live.read(raw)!==w||needsExplicitMigration(w))throw Error('赛事列表已变化，请重新选择。');
 const saved=live.save(port,raw,{...w,tournaments,revision:w.revision+1,
   activeTournamentId:ids.has(w.activeTournamentId??'')?null:w.activeTournamentId},validateWorkspaceState,protectLegacy);
 return ()=>live.accept(saved);
}
