import type { WorkspaceController } from '../components/ParticipantsPanel';
import type { MultiStageController } from '../application/useMultiStageWorkspace';
import { ParticipantsPanel } from '../components/ParticipantsPanel';

export function TeamsPage({ store, swissStore, onCreate }: { store: WorkspaceController; swissStore: MultiStageController; onCreate: () => void }) {
  return <div className="page-stack">
    <header className="page-header">
      <div><p className="page-eyebrow">TEAM LIBRARY</p><h1>队伍管理</h1><p className="page-subtitle">维护可复用的队伍档案与报名席位。赛事中的名称是创建时的快照，修改档案不会改写已创建赛事。</p></div>
      <button type="button" className="wb-button primary" onClick={onCreate}>＋ 新建赛事</button>
    </header>
    <div className="teams-layout">
      <div className="teams-main"><ParticipantsPanel store={store} swissStore={swissStore} onCreate={onCreate} /></div>
      <aside className="panel-card teams-side">
        <header><h2>说明</h2></header>
        <ul className="info-list">
          <li>“队伍管理”复用现有档案能力，可以是战队、个人或自定义角色。</li>
          <li>队伍名称最多 60 个字符；同一赛事中的报名快照互相独立。</li>
          <li>关联赛事未完成的战队暂不能转区；删除战队前也会检查全部关联赛事。</li>
          <li>存在未完成赛事时禁止删除；全部完成后会先锁定尚未锁定的关联赛事，再删除全局档案，历史快照保留。</li>
          <li>赛区从这里的队伍库中选择成员，不会复制队伍档案；转区不会改写历史赛事快照。</li>
        </ul>
        <header><h2>下一步</h2></header>
        <p className="panel-lead">队伍数量满足赛制要求后，即可新建赛事并自动带入报名席位。</p>
        <button type="button" className="wb-button full" onClick={onCreate}>前往新建赛事</button>
      </aside>
    </div>
  </div>;
}
