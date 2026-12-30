import type { WorkspaceController } from '../components/ParticipantsPanel';
import type { MultiStageController } from '../application/useMultiStageWorkspace';
import { formatBytes, workspaceUsage } from './usage';
import { APP_VERSION, APP_VERSION_LABEL, APP_VERSION_NAME } from './version';
import { MigrationPanel } from './MigrationPanel';

export function SettingsPage({ store, swissStore, onArchive, onEvents }: {
  store: WorkspaceController; swissStore: MultiStageController; onArchive: () => void; onEvents: () => void;
}) {
  const usage = workspaceUsage(store, swissStore);
  return <div className="page-stack">
    <header className="page-header">
      <div><p className="page-eyebrow">PREFERENCES</p><h1>设置</h1><p className="page-subtitle">本机工作空间信息、界面主题与数据入口。赛事规则与赛制配置属于具体赛事，在赛事设置中管理。</p></div>
    </header>
    <MigrationPanel store={store} swissStore={swissStore} />
    <div className="settings-layout">
      <div className="settings-main">
        <section className="panel-card">
          <header><h2>外观</h2><span className="status-chip status-complete"><i aria-hidden="true" />深色</span></header>
          <div className="setting-row"><div><strong>深色工作台主题</strong><p>默认使用深色主题，沿用原程序的蓝灰背景与面板配色，交互强调色统一为蓝色。</p></div><span className="setting-value">固定</span></div>
          <div className="setting-row"><div><strong>浅色主题</strong><p>按要求已移除浅色主题与主题切换入口，避免两套样式同时维护造成视觉不一致。</p></div><span className="setting-value muted">已移除</span></div>
        </section>
        <section className="panel-card">
          <header><h2>本机数据</h2></header>
          <dl className="settings-grid"><div><dt>独立淘汰赛</dt><dd>{usage.legacyEvents} 届 · {formatBytes(usage.legacy)}</dd></div><div><dt>瑞士轮赛事</dt><dd>{usage.swissEvents} 届 · {formatBytes(usage.multiStage)}</dd></div><div><dt>队伍档案</dt><dd>{usage.participants} 支</dd></div><div><dt>赛区</dt><dd>{usage.regions} 个</dd></div><div><dt>总占用</dt><dd>{formatBytes(usage.total)}</dd></div><div><dt>保存方式</dt><dd>浏览器 IndexedDB</dd></div></dl>
          <p className="panel-footnote">占用只是本应用存档键的字节数。清理浏览器站点数据会删除赛事，请定期导出统一备份。</p>
          <div className="cta-row"><button type="button" className="wb-button primary" onClick={onArchive}>打开存档管理</button><button type="button" className="wb-button" onClick={onEvents}>返回我的赛事</button></div>
        </section>
        <section className="panel-card">
          <header><h2>启动与访问</h2></header>
          <div className="setting-row"><div><strong>系列赛与归档</strong><p>在系列赛中载入赛前实力，赛季结束后确认自然调整。存档管理支持轻量导出与备份验证。</p></div><span className="setting-value">本机</span></div>
          <div className="setting-row"><div><strong>数据位置</strong><p>数据与浏览器地址绑定。请保持使用 127.0.0.1:5173，不要随意更换端口或清除站点数据。</p></div><span className="setting-value">本地</span></div>
        </section>
      </div>
      <aside className="settings-side">
        <section className="panel-card about-card"><div className="about-mark" aria-hidden="true">T</div><h2>Tournament Studio</h2><p>{APP_VERSION_LABEL} · {APP_VERSION_NAME}</p><dl className="summary-list"><div><dt>版本</dt><dd>{APP_VERSION}</dd></div><div><dt>模式</dt><dd>本地优先 · 无账号</dd></div><div><dt>赛制</dt><dd>小组赛 / 瑞士轮 / 单败 / 双败 / 自由组合</dd></div></dl></section>
        <section className="panel-card"><header><h2>本次整理范围</h2></header><ul className="info-list"><li>统一全局导航与赛事内部导航。</li><li>赛事阶段按赛制使用独立的对阵展示。</li><li>比赛操作集中到右侧详情面板。</li><li>独立赛区、战队关联及赛事只读保护。</li><li>不新增赛事规则，不修改核心算法与存档格式。</li></ul></section>
      </aside>
    </div>
  </div>;
}
