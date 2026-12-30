import { coreReader } from '../infrastructure/coreDatabase';
import { withBrowserWrite } from '../infrastructure/browserWrite';
import { useState } from 'react';
import type { WorkspaceController } from '../components/ParticipantsPanel';
import type { MultiStageController } from '../application/useMultiStageWorkspace';
import { Modal } from '../components/Modal';
import { runWorkspaceMigration } from '../application/workspaceMigration';
import { pageLockSupported } from '../application/pagePresence';
import { sha256Hex, rollbackCurrentMigration, finalizeCurrentMigration } from '../infrastructure/migrationTransaction';
import { readMigrationJournal } from '../infrastructure/storageGate';

/** Phase 1-only migration entry. Full region/team UI remains in phase 2. */
export function MigrationPanel({ store, swissStore }: { store: WorkspaceController; swissStore: MultiStageController }) {
  const needed = store.needsMigration || swissStore.needsMigration || store.migrationPending || swissStore.migrationPending;
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [message, setMessage] = useState('');
  if (!needed) return null;
  const pending = store.migrationPending || swissStore.migrationPending;
  let journal: ReturnType<typeof readMigrationJournal> = null;
  try { journal = readMigrationJournal(coreReader); } catch { journal = null; }
  const recover = async (mode: 'before' | 'after') => {
    if (!journal) { setMessage('迁移日志不存在或已损坏，请从统一备份恢复。'); return; }
    setBusy(true); setMessage('');
    try {
      if (mode === 'before') await withBrowserWrite(port => rollbackCurrentMigration(port, journal!.id));
      else await withBrowserWrite(port => finalizeCurrentMigration(port, journal!.id));
      store.reload(); swissStore.reload();
      setMessage(mode === 'before' ? '已恢复到迁移前状态，迁移日志已清理。' : '已确认迁移完成，迁移日志已清理。');
    } catch (error) { setMessage(error instanceof Error ? error.message : '恢复失败。'); }
    finally { setBusy(false); }
  };
  const run = async () => {
    setBusy(true); setMessage('');
    try {
      const preimage = await sha256Hex(`${store.rawSnapshot() ?? ''}\n${swissStore.rawSnapshot() ?? ''}`);
      const result = await withBrowserWrite(port => runWorkspaceMigration(port, preimage));
      store.reload(); swissStore.reload();
      setConfirming(false); setConfirmed(false);
      setMessage(result === 'already-migrated' ? '数据已经是 V0.9 格式，无需重复迁移。' : 'V0.9 数据迁移完成。请核对赛区、战队与两个瑞士轮赛事。');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '迁移未完成。');
      setConfirming(false); setConfirmed(false);
    } finally { setBusy(false); }
  };
  return <section className="panel-card migration-panel" aria-label="V0.9 数据迁移">
    <header><div><p className="panel-eyebrow">DATA MIGRATION</p><h2>{pending ? '迁移未完成或正在保护' : 'V0.9 数据迁移'}</h2></div><span className={`status-chip ${pending ? 'status-danger' : 'status-pending'}`}><i aria-hidden="true" />{pending ? '需恢复' : '待迁移'}</span></header>
    <p className="panel-lead">检测到 V0.8 存档。迁移只把赛区改为独立实体、把成员关系写入战队；不创建虚假赛事，不合并同名赛事，不修改两个瑞士轮赛事的历史与模拟。</p>
    <dl className="summary-list">
      <div><dt>战队</dt><dd>{store.state.participants.length} 支</dd></div>
      <div><dt>独立赛区</dt><dd>{store.state.regions?.length ?? 0} 个</dd></div>
      <div><dt>瑞士轮赛事</dt><dd>{swissStore.state.events.length} 届</dd></div>
      <div><dt>迁移前备份</dt><dd>请使用迁移前已导出的统一备份；旧数据上禁止重新导出混合格式</dd></div>
    </dl>
    {!pageLockSupported() && <p role="alert" className="warning-notice">当前浏览器不支持 Web Locks，迁移已禁用。请更换支持该 API 的浏览器。</p>}
    {pending && <p role="alert" className="warning-notice">检测到未完成的迁移日志。请先使用恢复流程确认迁移前/后状态；当前禁止普通写入和再次迁移。</p>}
    {message && <p role="status">{message}</p>}
    <div className="cta-row">
      {pending ? <>
        <button type="button" className="wb-button" disabled={busy || !journal} onClick={() => { void recover('before'); }}>恢复到迁移前</button>
        <button type="button" className="wb-button primary" disabled={busy || !journal} onClick={() => { void recover('after'); }}>确认迁移完成</button>
      </> : <button type="button" className="wb-button primary" disabled={busy || !pageLockSupported()} onClick={() => { setConfirmed(false); setConfirming(true); }}>执行 V0.9 迁移</button>}
    </div>
    {confirming && <Modal title="确认执行 V0.9 数据迁移" onCancel={() => setConfirming(false)}>
      <p>迁移会写入正式 Workspace 与多阶段存档的版本标记，并建立赛区/战队归属。此操作不可与旧 V0.8 页面同时进行。</p>
      <p className="warning-notice">请确认已导出统一备份，并关闭所有旧 V0.8 标签页。迁移后 V0.8 将无法读取新存档。</p>
      <label className="import-consent"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />我已导出备份，关闭所有旧版页面并停止旧版服务</label>
      {store.error && <p role="alert">{store.error}</p>}
      <div className="dialog-actions"><button type="button" className="secondary-button" onClick={() => setConfirming(false)}>取消</button><button type="button" className="primary-button" disabled={!confirmed || busy} onClick={() => { void run(); }}>{busy ? '迁移中…' : '确认迁移'}</button></div>
    </Modal>}
  </section>;
}
