import {useBook} from '../circuit/data'
import {periodsOf} from '../circuit/periods'
import {Ecosystem} from '../ecosystem/Ecosystem';
import {formatName} from './formatName';
import {AutomaticArchive} from '../circuit/VaultPanel';
import { useEffect, useMemo, useState } from 'react';
import { useWorkspace } from '../application/useWorkspace';
import { useMultiStageWorkspace } from '../application/useMultiStageWorkspace';
import { selectTournament } from '../application/tournamentManagement';
import { EventsPage } from './EventsPage';
import { CreateEventPage } from './CreateEventPage';
import { TeamsPage } from './TeamsPage';
import { ArchivePage } from './ArchivePage';
import { SettingsPage } from './SettingsPage';
import { EventWorkspace } from './EventWorkspace';
import { EventOverviewTab } from './EventOverviewTab';
import { RegionsPage } from './RegionsPage';
import { EventDataTab } from './EventDataTab';
import { EventSettingsTab } from './EventSettingsTab';
import { EventStageTab } from './EventStageTab';
import { NavIcon } from './NavIcon';
import { APP_VERSION, APP_VERSION_LABEL, APP_VERSION_NAME } from './version';
import { formatBytes, workspaceUsage } from './usage';
import { EVENT_TABS, type EventFamily, type EventTab } from './eventTypes';
import { FlowWorkspace } from '../flow/FlowWorkspace';
import { ComposedWorkspace } from '../composed/Workspace';

type View = 'eco' | 'circuit' | 'events' | 'create' | 'teams' | 'regions' | 'archive' | 'settings' | 'event' | 'composed';
const NAV_KEY = 'tournament-studio.v08.nav';
const views: View[] = ['eco','circuit','events', 'create', 'teams', 'regions', 'archive', 'settings', 'event', 'composed'];
const tabs: EventTab[] = ['overview', 'stage', 'data', 'settings'];
const NAV_ITEMS: { id: Exclude<View, 'event' | 'composed'>; label: string; icon: string }[] = [
  { id: 'events', label: '我的赛事', icon: 'events' },
  { id: 'circuit', label: '系列赛', icon: 'data' },
  { id: 'create', label: '新建赛事', icon: 'create' },
  { id: 'teams', label: '队伍管理', icon: 'teams' },
  { id: 'regions', label: '赛区', icon: 'regions' },
  { id: 'archive', label: '存档管理', icon: 'archive' },
  { id: 'settings', label: '设置', icon: 'settings' },
];

function loadNav(): { view: View; tab: EventTab; family: EventFamily } {
  try {
    const raw = sessionStorage.getItem(NAV_KEY);
    if (!raw) return { view: 'events', tab: 'overview', family: 'legacy' };
    const parsed = JSON.parse(raw) as { view?: unknown; tab?: unknown; family?: unknown };
    return {
      view: views.includes(parsed.view as View) ? parsed.view as View : 'events',
      tab: tabs.includes(parsed.tab as EventTab) ? parsed.tab as EventTab : 'overview',
      family: parsed.family === 'swiss' ? 'swiss' : 'legacy',
    };
  } catch { return { view: 'events', tab: 'overview', family: 'legacy' }; }
}

export function App() {
  const store = useWorkspace();
  const swissStore = useMultiStageWorkspace();
  const [modern,setModern]=useState(()=>{try{return localStorage['ts.layout']!=='classic'}catch{return true}});
  const [system,setSystem]=useState('');
  const [nav, setNav] = useState(loadNav);
  const [createRegionId, setCreateRegionId] = useState<string | undefined>();
  useEffect(() => { document.documentElement.dataset.theme = 'dark'; }, []);
  useEffect(() => { try { sessionStorage.setItem(NAV_KEY, JSON.stringify(nav)); } catch { /* navigation still works without persistence */ } }, [nav]);
  const activeTournament = store.state.tournaments.find(tournament => tournament.id === store.state.activeTournamentId);
  const activeSwiss = swissStore.state.events.find(event => event.id === swissStore.state.activeEventId);
  const activeComposed = swissStore.state.composedEvents?.find(event => event.id === swissStore.state.activeComposedId);
  const hasCurrent = nav.family === 'legacy' ? !!activeTournament : !!activeSwiss;
  const view: View = (nav.view === 'event' && !hasCurrent) || (nav.view === 'composed' && !activeComposed) ? 'events' : nav.view==='eco'?'circuit':nav.view;
  const {book}=useBook()
  const focusId=view==='composed'?activeComposed?.id:view==='event'?(nav.family==='legacy'?activeTournament?.id:activeSwiss?.id):undefined
  const periodTag=useMemo(()=>{
    if(!focusId)return
    for(const l of book.leagues)for(const [i,y] of l.seasons.entries()){
      if(!y.items.some(t=>t.id===focusId))continue
      const a=book.systems?.find(z=>z.season===y.id&&z.nodes.some(n=>n.event===focusId))
      const n=a?.nodes.find(t=>t.event===focusId)
      const index=n?.period??periodsOf(y).findIndex(p=>p.items.some(t=>t.id===focusId))
      return {id:a?.id??(y.closed?'history/'+l.id+'/'+y.id:'series/'+l.id),label:l.name+' / 第 '+(i+1)+' 赛季 / 第 '+(index+1)+' 期'+(a?' · '+a.periods[index]:'')+(y.closed||index<(a?.settled??0)?' · 已结算':'')}
    }
  },[book,focusId])
  const currentName = nav.view === 'composed' ? activeComposed?.name : nav.family === 'legacy' ? activeTournament?.name : activeSwiss?.name;
  const currentFormat = nav.view === 'composed' ? activeComposed?.kind==='flow-event'?'自由组合赛事':activeComposed?.standalone ? '独立小组赛' : '组合赛事 · 小组赛 → 八强' : nav.family === 'legacy' ? activeTournament ? formatName(activeTournament.template.name) : undefined : activeSwiss?.standalone ? '独立瑞士轮' : activeSwiss ? `${activeSwiss.entries.length} 人瑞士轮` : undefined;

  const usage = useMemo(() => workspaceUsage(store, swissStore), [store.state, swissStore.state]);
  useEffect(() => {
    window.tournamentBack = () => {
      const dialog = Array.from(document.querySelectorAll('dialog[open]')).at(-1);
      if (dialog) {
        dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
        return true;
      }
      const detail = document.querySelector<HTMLButtonElement>('.stage-side .side-close');
      if (detail) { detail.click(); return true; }
      if (view === 'events') return false;
      if (view === 'event' && nav.tab !== 'overview') changeTab('overview');
      else go('events');
      return true;
    };
    return () => { delete window.tournamentBack; };
  }, [view, nav.tab]);
  const feedback = store.error || swissStore.error || store.message || swissStore.message;
  const feedbackError = !!(store.error || swissStore.error);
  const [preferred,remember]=useState(''),[fromSeries,returnSeries]=useState(false);
  const go = (next: Exclude<View, 'event'>) => {
    setNav(previous => ({ ...previous, view: next }));
    requestAnimationFrame(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  };
  const openCreate = (regionId?: string) => {
    returnSeries(view==='circuit');
    setCreateRegionId(regionId);
    go('create');
  };
  const changeTab = (tab: EventTab) => {
    setNav(previous => ({ ...previous, tab }));
    requestAnimationFrame(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  };
  const openFamily = (family: EventFamily) => {
    setNav(previous => ({ ...previous, view: 'event', family, tab: 'overview' }));
    requestAnimationFrame(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  };
  const openSpecificEvent = async (family: EventFamily, id: string) => {
    if (family === 'legacy') {
      if (!await store.update(state => selectTournament(state, id), '已切换赛事。')) return;
    } else if (!await swissStore.update(state => ({ ...state, activeEventId: id }), '已切换赛事。')) return;
    openFamily(family);
  };
  const openRegionsFor = () => {
    setNav(previous => ({ ...previous, view: 'regions' }));
    requestAnimationFrame(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  };
  const openCurrent = () => {
    if (nav.view === 'composed' && activeComposed) { setNav(previous => ({ ...previous, view: 'composed' })); return; }
    const family: EventFamily = nav.family === 'legacy' && !activeTournament && activeSwiss ? 'swiss' : nav.family === 'swiss' && !activeSwiss && activeTournament ? 'legacy' : nav.family;
    setNav(previous => ({ ...previous, view: 'event', family }));
    requestAnimationFrame(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  };
  const switchEvent = async (value: string, tab?: EventTab) => {
    const separator = value.indexOf(':');
    if (separator < 0) return;
    const family = value.slice(0, separator), id = value.slice(separator + 1);
    if (family === 'composed' && id) { if (await swissStore.update(s => ({ ...s, activeComposedId: id }), '已切换赛事')) go('composed'); return; }
    if (!id || (family !== 'legacy' && family !== 'swiss')) return;
    if (family === 'legacy') {
      if (!await store.update(state => selectTournament(state, id), '已切换赛事。')) return;
    } else if (!await swissStore.update(state => ({ ...state, activeEventId: id }), '已切换赛事。')) return;
    setNav(previous => ({ ...previous, view: 'event', family, tab: tab ?? previous.tab }));
    requestAnimationFrame(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  };
  const clearFeedback = () => { store.reportError(''); swissStore.reportError(''); };
  const pageLabel = view === 'composed' ? activeComposed?.kind==='flow-event'?'自由组合赛事':activeComposed?.standalone ? '独立小组赛' : '组合赛事工作台' : view === 'event' ? EVENT_TABS.find(item => item.id === nav.tab)?.label ?? '赛事' : NAV_ITEMS.find(item => item.id === view)?.label ?? '我的赛事';
  return <div className={modern?"wb-shell ui-new":"wb-shell"} data-view={view}>
    <a className="skip-link" href="#main">跳至主要内容</a>
    <aside className="wb-sidebar">
      <div className="wb-brand"><div className="wb-brand-mark" aria-hidden="true">T<span>↗</span></div><div><strong>Tournament Studio</strong><span>{APP_VERSION_LABEL} · {APP_VERSION_NAME}</span></div></div>
      <p className="wb-nav-label">赛事工作空间</p>
      <nav className="wb-nav" aria-label="主导航">
        {NAV_ITEMS.map(item => <button type="button" key={item.id} aria-label={item.label} data-page={item.id} className={`wb-nav-item ${(view === item.id || (item.id === 'events' && (view === 'event' || view === 'composed'))) ? 'is-active' : ''}`} aria-current={(view === item.id || (item.id === 'events' && (view === 'event' || view === 'composed'))) ? 'page' : undefined} onClick={() => { returnSeries(false); if(item.id==='circuit'&&view==='circuit')setSystem(''); if (item.id === 'create') setCreateRegionId(undefined); go(item.id); }}>
          <NavIcon name={item.icon} /><span>{item.label}</span>
        </button>)}
      </nav>
      <div className={`wb-current-event ${currentName ? '' : 'is-empty'}`}>
        <span className="wb-current-label">当前赛事</span>
        {currentName ? <>
          <strong title={currentName}>{currentName}</strong>
          <small>{currentFormat}</small>
          <button type="button" onClick={openCurrent}>进入赛事工作台 →</button>
        </> : <>
          <p>尚未打开赛事</p>
          <button type="button" onClick={() => go('events')}>选择一届赛事</button>
        </>}
      </div>
      <div className="wb-sidebar-foot">
        <div className="wb-usage"><span>本机存档</span><strong>{formatBytes(usage.total)}</strong></div>
        <p>{usage.legacyEvents + usage.swissEvents + (swissStore.state.composedEvents?.length ?? 0)} 届赛事 · {usage.participants} 支队伍</p>
        <div className="wb-sidebar-meta"><span>{APP_VERSION_LABEL} / {APP_VERSION}</span><span className="wb-local"><i aria-hidden="true" />本地自动保存</span></div>
      </div>
    </aside>
    <div className="wb-main">
      <header className="wb-topbar">
        <div className="wb-breadcrumb"><span>工作空间</span><i>/</i>{view === 'event' ? <><button type="button" className="crumb-link" onClick={() => go('events')}>我的赛事</button><i>/</i><strong title={currentName}>{currentName}</strong><i>/</i><span>{pageLabel}</span></> : <strong>{pageLabel}</strong>}</div>
        <div className="wb-topbar-actions">{view==='events'&&<div className="wb-uiswitch" role="group" aria-label="切换界面">{['经典 UI','新版 UI'].map((label,i)=><button key={label} type="button" aria-pressed={!!i===modern} onClick={()=>{setModern(!!i);try{localStorage['ts.layout']=i?'modern':'classic'}catch{/* session only */}}}>{label}</button>)}</div>}<span className="wb-status"><i aria-hidden="true" />本地运行</span><span className="wb-version-chip">{APP_VERSION_LABEL}</span></div>
      </header>
      <main id="main" tabIndex={-1} className={`wb-content ${view === 'event' && nav.tab === 'stage' ? 'is-stage' : ''}`}>
        {periodTag&&<button className="ts-period-return" onClick={()=>{setSystem(periodTag.id);go('circuit')}}>← {periodTag.label}</button>}
        {feedback && <div className={`wb-toast ${feedbackError ? 'is-error' : ''}`} role={feedbackError ? 'alert' : 'status'}><span>{feedback}</span><button type="button" aria-label="关闭操作反馈" onClick={clearFeedback}>×</button></div>}
        {(store.unsaved || swissStore.unsaved || store.blocked || swissStore.blocked) && <div className="wb-alert" role="alert">
          <div><strong>{store.blocked || swissStore.blocked ? '存档不可写，已停止覆盖' : '有未保存的操作'}</strong><p>{store.blocked || swissStore.blocked ? '原存档保持不变。请先到存档管理导出或恢复，再继续操作。' : '当前页面仍显示原存档。请在刷新或关闭前到存档管理导出未保存内容。'}</p></div>
          <button type="button" className="wb-button" onClick={() => go('archive')}>前往存档管理</button>
        </div>}
        {view==='circuit'&&<Ecosystem rememberBatch={ids=>{
          const key='ts156.paused.'+system;
          try{if(ids.length)sessionStorage.setItem(key,JSON.stringify(ids));else sessionStorage.removeItem(key)}catch{/* optional navigation state */}
        }} store={store} multi={swissStore} selected={system} select={setSystem} open={key=>switchEvent(key,'stage')} circuit={remember}/>}
        {view === 'events' && <AutomaticArchive store={store} multi={swissStore}/>}
        {view === 'events' && <EventsPage store={store} swissStore={swissStore} family={nav.family} onCreate={() => openCreate()} onOpenLegacy={id => id ? openSpecificEvent('legacy', id) : openFamily('legacy')} onOpenSwiss={id => id ? openSpecificEvent('swiss', id) : openFamily('swiss')} onOpenComposed={id => id ? switchEvent('composed:' + id) : go('composed')} onDeleted={() => setNav(previous => ({ ...previous, view: 'events' }))} />}
        {view === 'create' && <CreateEventPage seriesId={fromSeries?preferred:undefined} store={store} swissStore={swissStore} initialRegionId={createRegionId} onCreated={() => { setCreateRegionId(undefined); if(fromSeries){returnSeries(false);go('circuit');return} openFamily('legacy'); }} onSwissCreated={() => { setCreateRegionId(undefined); if(fromSeries){returnSeries(false);go('circuit');return} openFamily('swiss'); }} onComposedCreated={() => {go(fromSeries?'circuit':'composed');returnSeries(false)}} onGoTeams={() => go('teams')} />}
        {view === 'composed' && activeComposed?.kind==='flow-event' && <FlowWorkspace legacyStore={store} onSwitch={switchEvent} key={activeComposed.id} event={activeComposed} store={swissStore} onBack={() => go('events')} onArchive={() => go('archive')} />}
        {view === 'composed' && activeComposed?.kind==='composed-event' && <ComposedWorkspace legacyStore={store} onSwitch={switchEvent} key={activeComposed.id} event={activeComposed} store={swissStore} onBack={() => go('events')} onArchive={() => go('archive')} />}
        {view === 'teams' && <TeamsPage store={store} swissStore={swissStore} onCreate={() => openCreate()} />}
        {view === 'regions' && <RegionsPage store={store} swissStore={swissStore} onOpenEvent={key => switchEvent(key, 'overview')} onCreateEvent={regionId => openCreate(regionId)} onGoTeams={() => go('teams')} />}
        {view === 'archive' && <ArchivePage store={store} swissStore={swissStore} onImported={() => { requestAnimationFrame(() => window.scrollTo({ top: 0, behavior: 'instant' })); }} onGoEvents={() => go('events')} />}
        {view === 'settings' && <SettingsPage store={store} swissStore={swissStore} onArchive={() => go('archive')} onEvents={() => go('events')} />}
        {view === 'event' && <EventWorkspace
          family={nav.family} tournament={nav.family === 'legacy' ? activeTournament : undefined} event={nav.family === 'swiss' ? activeSwiss : undefined}
          store={store} swissStore={swissStore} tab={nav.tab} onTab={changeTab}
          onBack={() => go('events')} onSwitch={switchEvent} onArchive={() => go('archive')}>
          {nav.tab === 'overview' && <EventOverviewTab family={nav.family} tournament={nav.family === 'legacy' ? activeTournament : undefined} event={nav.family === 'swiss' ? activeSwiss : undefined} store={store} onStage={() => changeTab('stage')} onRegions={openRegionsFor} onData={() => changeTab('data')} onSettings={() => changeTab('settings')} />}
          {nav.tab === 'stage' && <EventStageTab key={`${nav.family}:${nav.family === 'legacy' ? activeTournament!.id : activeSwiss!.id}`} family={nav.family} tournament={nav.family === 'legacy' ? activeTournament : undefined} event={nav.family === 'swiss' ? activeSwiss : undefined} store={store} swissStore={swissStore} />}
          {nav.tab === 'data' && <EventDataTab family={nav.family} tournament={nav.family === 'legacy' ? activeTournament : undefined} event={nav.family === 'swiss' ? activeSwiss : undefined} />}
          {nav.tab === 'settings' && <EventSettingsTab family={nav.family} tournament={nav.family === 'legacy' ? activeTournament : undefined} event={nav.family === 'swiss' ? activeSwiss : undefined} store={store} swissStore={swissStore} onArchive={() => go('archive')} onGoStage={() => changeTab('stage')} />}
        </EventWorkspace>}
        <footer className="wb-footer"><span>TOURNAMENT STUDIO · {APP_VERSION_LABEL}</span><span>赛事有边界，想象无上限。</span></footer>
      </main>
    </div>
  </div>;
}
