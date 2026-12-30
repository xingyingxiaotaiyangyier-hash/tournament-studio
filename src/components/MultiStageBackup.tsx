import { downloadJson } from '../infrastructure/download';
import { useRef, useState } from 'react';
import type { MultiStageWorkspace } from '../domain/swissEvent';
import type { MultiStageController } from '../application/useMultiStageWorkspace';
import { exportMultiStageBackup, parseMultiStageBackup } from '../infrastructure/multiStageBackup';
import { MAX_SWISS_IMPORT_BYTES } from '../infrastructure/multiStageStorage';
import { Modal } from './Modal';

export function MultiStageBackup({ store }: { store: MultiStageController }) {
  const input = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<{ state: MultiStageWorkspace; baseline: string | null } | null>(null);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const download = (unsaved = false) => {
    try {
      const workspace = unsaved && store.unsaved ? store.unsaved : store.state;
      const raw = exportMultiStageBackup(workspace);
      downloadJson(`Tournament-Studio-Multistage-v${workspace.version}-${unsaved ? 'UNSAVED-' : ''}${new Date().toISOString().replace(/[:.]/g, '-')}-${crypto.randomUUID().slice(0, 8)}.json`, raw);
    } catch (error) { store.reportError(error instanceof Error ? error.message : '导出失败'); }
  };
  return <section className="workspace-backup" aria-label="瑞士轮存档管理"><button className="secondary-button" disabled={store.blocked || store.needsMigration} onClick={() => download()}>导出瑞士轮存档</button>
    <button className="secondary-button" disabled={store.blocked || store.needsMigration || busy} onClick={() => input.current?.click()}>导入瑞士轮存档</button><span>包含全部瑞士轮赛事及关联八强、历史和锁定；独立淘汰赛请使用原存档入口。</span>
    {store.unsaved && <><button className="secondary-button" onClick={() => download(true)}>导出瑞士轮未保存操作</button><p role="alert">上次操作未保存。页面仍显示原存档；刷新或继续操作前可导出未保存内容。</p></>}
    <input ref={input} hidden type="file" accept=".json,application/json" aria-label="选择瑞士轮存档文件" onChange={async e => {
      const file = e.target.files?.[0]; e.target.value = ''; if (!file) return;
      const baseline = store.rawSnapshot(); setBusy(true);
      try {
        if (file.size > MAX_SWISS_IMPORT_BYTES) throw new Error('备份超过128 MiB，未导入');
        const state = parseMultiStageBackup(await file.text()); setConsent(false); setPreview({ state, baseline }); store.reportError('');
      } catch (error) { store.reportError(error instanceof Error ? error.message : '导入失败'); }
      finally { setBusy(false); }
    }} />
    {preview && <Modal title="确认导入瑞士轮存档" onCancel={() => setPreview(null)}><p>包含 {preview.state.events.length} 届瑞士轮赛事：{preview.state.events.map(e => e.name).join('、') || '空存档'}。</p>
      {!!(preview.state.groupStages?.length || store.state.groupStages?.length) && <p className="warning-notice">内部阶段也将替换：本机 {store.state.groupStages?.length ?? 0} 个，文件 {preview.state.groupStages?.length ?? 0} 个；请先使用统一备份保留全部记录。</p>}
      {!!(preview.state.composedEvents?.length || store.state.composedEvents?.length) && <p className="warning-notice">独立小组赛与组合赛事也将替换：本机 {store.state.composedEvents?.length ?? 0} 届，文件 {preview.state.composedEvents?.length ?? 0} 届，包括全部阶段及历史；请先导出统一备份。</p>}
      <p className="warning-notice">将替换当前 {store.state.events.length} 届瑞士轮赛事及其关联八强、草稿、结果和历史。V0.5旧赛事与队伍档案不受影响。</p>
      <button className="secondary-button" onClick={() => download()}>先备份现有瑞士轮存档</button>
      <label><input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)} />我已备份并确认替换瑞士轮存档</label>
      {store.error && <p role="alert">{store.error}</p>}
      <div className="dialog-actions"><button className="secondary-button" onClick={() => setPreview(null)}>取消</button><button className="primary-button" disabled={!consent || store.blocked} onClick={async () => {
        if (await store.importBackup(preview.state, preview.baseline)) setPreview(null);
      }}>确认导入瑞士轮</button></div>
    </Modal>}
  </section>;
}
