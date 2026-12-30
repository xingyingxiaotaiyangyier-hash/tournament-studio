import {VaultPanel} from '../circuit/VaultPanel';
import {Archive} from '../circuit/Archive';
import type { WorkspaceController } from '../components/ParticipantsPanel';
import type { MultiStageController } from '../application/useMultiStageWorkspace';
import { UnifiedBackup } from '../components/UnifiedBackup';
import { WorkspaceBackup } from '../components/WorkspaceBackup';
import { MultiStageBackup } from '../components/MultiStageBackup';
import { formatBytes, workspaceUsage } from './usage';

export function ArchivePage({ store, swissStore, onImported, onGoEvents }: {
  store: WorkspaceController; swissStore: MultiStageController; onImported: () => void; onGoEvents: () => void;
}) {
  const usage = workspaceUsage(store, swissStore);
  const unsaved = !!store.unsaved || !!swissStore.unsaved || store.blocked || swissStore.blocked;
  return <div className="page-stack">
    <header className="page-header">
      <div><p className="page-eyebrow">ARCHIVE &amp; BACKUP</p><h1>存档管理</h1><p className="page-subtitle">导出全部赛事、导入备份与恢复未完成导入。统一备份包含赛事体系、系列赛、各赛制的比赛和历史记录。</p></div>
      <button type="button" className="wb-button" onClick={onGoEvents}>返回我的赛事</button>
    </header>
    <div className="archive-layout">
      <section className="panel-card archive-main">
        <header><h2>统一备份</h2><span className="status-chip status-idle"><i aria-hidden="true" />推荐</span></header>
        <p className="panel-lead">统一导出会把所有赛事、队伍档案、历史、模拟记录与撤销记录打包为一个 JSON 文件。导入采用追加方式，默认不覆盖本机赛事。</p>
        <UnifiedBackup store={store} multi={swissStore} onImported={onImported} />
        {!unsaved&&window.StudioVault&&<VaultPanel store={store} multi={swissStore}/>}
        {!unsaved&&<Archive store={store} multi={swissStore}/>}
        <details className="legacy-backup-options" open={unsaved || undefined}>
          <summary>旧版单独备份与紧急导出</summary>
          <p className="panel-footnote">仅用于兼容旧文件或在上次写入失败时导出内存中的未保存操作。日常备份请使用上方统一备份。</p>
          <div className="legacy-backup-grid"><WorkspaceBackup store={store} onImported={onImported} /><MultiStageBackup store={swissStore} /></div>
        </details>
      </section>
      <aside className="archive-side">
        <section className="panel-card"><header><h2>本机存档</h2></header><dl className="summary-list"><div><dt>独立淘汰赛</dt><dd>{usage.legacyEvents} 届</dd></div><div><dt>瑞士轮赛事</dt><dd>{usage.swissEvents} 届</dd></div><div><dt>独立小组赛与组合赛事</dt><dd>{swissStore.state.composedEvents?.length ?? 0} 届</dd></div><div><dt>队伍档案</dt><dd>{usage.participants} 支</dd></div><div><dt>赛区</dt><dd>{usage.regions} 个</dd></div><div><dt>占用</dt><dd>{formatBytes(usage.total)}</dd></div></dl><p className="panel-footnote">占用为本应用两个存档键的原始字节数，不是浏览器配额总量。</p></section>
        <section className="panel-card"><header><h2>恢复步骤</h2></header><ol className="step-list"><li>导出并确认当前存档文件已保存。</li><li>选择统一备份文件，核对摘要与冲突提示。</li><li>勾选确认后追加导入；冲突默认拒绝，需明确跳过。</li><li>导入完成后刷新并核对赛事列表与历史。</li></ol></section>
        <section className="panel-card"><header><h2>注意</h2></header><ul className="info-list"><li>{window.TournamentFiles ? '数据保存在本机，卸载或清除应用数据前请先导出。' : '请继续使用同一设备和版本。Windows 版保存在本机 SQLite，网页版使用 IndexedDB。'}</li><li>清除浏览器站点数据会删除存档，导出备份不能包含未保存到本机的内容。</li><li>新版本存档包含 V0.9 独立赛区及锁定保护字段，旧版本软件可能无法读取或导出。</li><li>冲突默认保留本机进度。仅当文件延续本机历史时可勾选续赛，两端各自修改的记录不会自动合并。</li></ul></section>
      </aside>
    </div>
  </div>;
}
