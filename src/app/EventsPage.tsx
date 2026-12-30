import {QuickDelete} from './QuickDelete';
import { useMemo, useState } from 'react';
import type { WorkspaceController } from '../components/ParticipantsPanel';
import type { MultiStageController } from '../application/useMultiStageWorkspace';
import { TournamentList } from '../components/TournamentList';
import { MultiStageEventCards } from '../components/MultiStageEventCards';
import { swissFinished } from '../application/swissStage';
import { replaySwissEvent } from '../application/swissActions';
import { champion } from '../core/engine';
import type { EventFamily } from './eventTypes';
import { RegionEventGroups } from './RegionEventGroups';
import { combinedSummary } from '../composed/summary';
import { ComposedCards } from '../composed/Workspace';

export function EventsPage({ store, swissStore, family, onCreate, onOpenLegacy, onOpenSwiss, onOpenComposed, onDeleted }: {
  store: WorkspaceController; swissStore: MultiStageController; family: EventFamily;
  onCreate: () => void; onOpenLegacy: (id?: string) => void; onOpenSwiss: (id?: string) => void; onOpenComposed: (id?: string) => void; onDeleted: () => void;
}) {
  const [deleting,showDelete]=useState(false),[deleted,setDeleted]=useState(0);
  const [mode, setMode] = useState<'all' | 'regions'>('all');
  const [query,search]=useState(''),[page,selectPage]=useState(0);
  const catalog=useMemo(()=>{
    const items=[...store.state.tournaments,...swissStore.state.events,...swissStore.state.composedEvents??[]];
    if(items.length<=48)return null;
    const q=query.trim().toLowerCase();
    const filtered=items.filter(t=>t.name.toLowerCase().includes(q)).sort((a,b)=>b.createdAt.localeCompare(a.createdAt));
    const last=Math.max(0,Math.ceil(filtered.length/48)-1),now=Math.min(last,page);
    return {visible:new Set(filtered.slice(now*48,(now+1)*48).map(x=>x.id)),last,now,total:filtered.length};
  },[store.state,swissStore.state,page,query]);
  const paged=catalog?{...store,state:{...store.state,tournaments:store.state.tournaments.filter(x=>catalog.visible.has(x.id))}}:store;
  const sub=catalog?{...swissStore,state:{...swissStore.state,events:swissStore.state.events.filter(x=>catalog.visible.has(x.id)),composedEvents:swissStore.state.composedEvents?.filter(x=>catalog.visible.has(x.id))}}:swissStore;
  const legacyTotal = store.state.tournaments.length;
  const swissTotal = swissStore.state.events.length;
  const composed = useMemo(() => (swissStore.state.composedEvents ?? []).map(e => ({ event: e, summary: combinedSummary(e) })), [swissStore.state.composedEvents]);
  const total = legacyTotal + swissTotal + composed.length;
  const legacyDone = store.state.tournaments.filter(tournament => tournament.status === 'completed' || !!champion(tournament)).length;
  const swissStates = useMemo(() => swissStore.state.events.map(event => {
    const view = replaySwissEvent(event).event;
    const done = swissFinished(event,view);
    const started = view.swiss.rounds.some(round => round.startedAt !== null) || 'tournament' in view.playoffs;
    return { done, started };
  }), [swissStore.state.events]);
  const standaloneCount = composed.filter(e=>e.event.standalone).length;
  const done = legacyDone + swissStates.filter(state => state.done).length + composed.filter(e => e.summary.done).length;
  const active = swissStates.filter(state => !state.done && state.started).length + store.state.tournaments.filter(tournament => !champion(tournament) && tournament.matches.some(match => match.result)).length + composed.filter(e => !e.summary.done && e.summary.started).length;
  return <div className="page-stack">
    <header className="page-header">
      <div><p className="page-eyebrow">TOURNAMENT WORKSPACE</p><h1>我的赛事</h1><p className="page-subtitle">全部赛事仍在这里统一管理；赛区分类只是同一份数据的另一种分组视图。</p></div>
      <div className="qd-actions"><button type="button" className="wb-button" disabled={!total||store.blocked||swissStore.blocked} onClick={()=>{setDeleted(0);showDelete(true)}}>快速删除</button>
      <button type="button" className="wb-button primary" onClick={onCreate}>＋ 新建赛事</button></div>
    </header>
    {deleting&&<QuickDelete stores={{store,multi:swissStore}} initialQuery={mode==='all'?query:''} close={n=>{showDelete(false);setDeleted(n);if(n)onDeleted()}}/>}
    {deleted>0&&<div role="status" className="qd-row">已删除 {deleted} 届赛事。{window.StudioVault?'已保留删除前恢复点。':''}<button type="button" onClick={()=>setDeleted(0)}>关闭</button></div>}
    <nav className="view-tabs" aria-label="赛事视图"><button type="button" className={mode === 'all' ? 'is-active' : ''} aria-pressed={mode === 'all'} onClick={() => setMode('all')}>全部赛事</button><button type="button" className={mode === 'regions' ? 'is-active' : ''} aria-pressed={mode === 'regions'} onClick={() => setMode('regions')}>赛区分类</button><span>{total} 届赛事</span></nav>
    <div className="stat-strip">
      <div className="stat-tile"><span>全部赛事</span><strong>{total}</strong><small>{legacyTotal} 届淘汰赛 · {swissTotal} 届瑞士轮 · {standaloneCount} 届独立小组赛 · {composed.length-standaloneCount} 届组合赛事</small></div>
      <div className="stat-tile"><span>进行中</span><strong>{active}</strong><small>已有比赛结果、尚未结束</small></div>
      <div className="stat-tile"><span>已完成</span><strong>{done}</strong><small>已产生冠军或整届结束</small></div>
      <div className="stat-tile"><span>队伍档案</span><strong>{store.state.participants.length}</strong><small>可在队伍管理中维护</small></div>
    </div>
    {mode==='all'&&catalog&&<div className="fl-line"><input type="search" aria-label="查找赛事" placeholder="输入赛事名称" value={query} onChange={e=>{search(e.target.value);selectPage(0)}}/><span className="fl-grow">共 {catalog.total} 届 · 第 {catalog.now+1} / {catalog.last+1} 页</span><button disabled={!catalog.now} onClick={()=>selectPage(catalog.now-1)}>上一页</button><button disabled={catalog.now===catalog.last} onClick={()=>selectPage(catalog.now+1)}>下一页</button></div>}
    {mode === 'all' ? <TournamentList
      showHeading={false}
      active={family === 'legacy'}
      extraCount={swissStore.state.events.length + composed.length}
      extraEvents={<><MultiStageEventCards active={family === 'swiss'} store={sub} onOpen={() => onOpenSwiss()} onDeleted={onDeleted} /><ComposedCards store={sub} onOpen={() => onOpenComposed()} onDeleted={onDeleted} /></>}
      store={paged}
      onCreate={onCreate}
      onOpen={() => onOpenLegacy()}
      onDeleted={onDeleted}
    /> : <><RegionEventGroups store={store} swissStore={swissStore} onOpen={(family, id) => family === 'legacy' ? onOpenLegacy(id) : family === 'swiss' ? onOpenSwiss(id) : onOpenComposed(id)} /></>}
    <section className="panel-card workspace-note">
      <div><strong>本地优先 · 自动保存</strong><p>每届赛事独立保存进度、历史与撤销记录。切换赛事不会丢失数据；重要节点建议先到存档管理导出统一备份。</p></div>
      <span className="small-chip">{window.TournamentFiles ? '本机存储' : '本机浏览器'}</span>
    </section>
  </div>;
}
