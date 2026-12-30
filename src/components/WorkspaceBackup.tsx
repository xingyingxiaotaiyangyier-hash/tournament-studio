import { downloadJson } from '../infrastructure/download';
import { useRef, useState } from 'react';
import type { Workspace } from '../domain/models';
import type { WorkspaceController } from './ParticipantsPanel';
import { exportBackup, MAX_BACKUP_BYTES, parseBackup } from '../infrastructure/workspaceBackup';
import { Modal } from './Modal';

export function WorkspaceBackup({ store, onImported }: { store: WorkspaceController; onImported: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<{ raw: string; state: Workspace; baseline: string | null } | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const download = (recovery = false) => {
    try {
      const contents = exportBackup(recovery && store.unsaved ? store.unsaved : store.state);
      downloadJson(`Tournament-Studio-${recovery ? 'UNSAVED-' : ''}workspace-v${JSON.parse(contents).formatVersion}-${new Date().toISOString().replace(/[:.]/g, '-')}-${crypto.randomUUID().slice(0, 8)}.json`, contents);
      setFeedback('已发起下载，请确认文件已保存；当前存档未改变。');
    } catch (error) { setFeedback(error instanceof Error ? error.message : '导出失败。'); }
  };
  return <section className="workspace-backup" aria-label="存档管理">
    <button className="secondary-button" disabled={store.blocked || store.needsMigration} onClick={() => download()}>导出存档</button>
    {store.unsaved && <><button className="secondary-button" onClick={() => download(true)}>导出未保存操作</button><span role="alert">上次操作未保存。当前页面仍是原存档；未保存操作只暂存在内存，请继续操作、刷新或关闭前导出。</span></>}
    <button className="secondary-button" disabled={store.blocked || store.needsMigration || busy} onClick={() => input.current?.click()}>导入存档</button>
    <span>备份当前完整工作区；导入会替换现有数据。</span>
    <input ref={input} type="file" accept=".json,application/json" aria-label="选择存档文件" hidden onChange={async event => {
      const file = event.target.files?.[0]; event.target.value = '';
      if (!file) return;
      setBusy(true); setFeedback('');
      const baseline = store.rawSnapshot();
      try {
        if (file.size > MAX_BACKUP_BYTES) throw new Error('存档超过128 MiB，未导入。');
        const raw = await file.text(); const state = parseBackup(raw);
        saving.current = false; setConfirmed(false); setPreview({ raw, state, baseline });
      } catch (error) { setFeedback(error instanceof Error ? error.message : '存档无效，未导入。'); }
      finally { setBusy(false); }
    }} />
    {feedback && <p role="status">{feedback}</p>}
    {preview && <Modal title="确认导入存档" onCancel={() => setPreview(null)}>
      <p>文件包含 {preview.state.participants.length} 个队伍档案、{preview.state.tournaments.length} 届赛事、{preview.state.tournaments.reduce((n, t) => n + t.matches.filter(m => m.result).length, 0)} 场有记录的比赛。</p>
      <p>{preview.state.tournaments.map(t => `${t.name}（${t.entries.length}人）`).join('、') || '空工作区'}</p>
      <p className="warning-notice">将完整替换当前 {store.state.participants.length} 个队伍档案和 {store.state.tournaments.length} 届赛事，不进行合并。同名或同编号也会替换。历史和可用的模拟撤销记录来自导入文件。</p>
      <button className="secondary-button" onClick={() => download()}>先导出现有存档</button>
      {feedback && <p>{feedback}</p>}
      <label className="import-consent"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />我已保存所需备份，确认替换整个工作区</label>
      {store.error && <p role="alert">{store.error}</p>}
      <div className="dialog-actions"><button className="secondary-button" onClick={() => setPreview(null)}>取消</button><button className="primary-button" disabled={!confirmed || store.blocked} onClick={async () => {
        if (saving.current) return; saving.current = true;
        if (await store.importBackup(preview.raw, preview.baseline)) { setPreview(null); setFeedback('导入成功。'); onImported(); }
        else saving.current = false;
      }}>确认替换并导入</button></div>
    </Modal>}
  </section>;
}
