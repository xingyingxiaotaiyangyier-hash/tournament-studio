import {WaitingSeats} from './SeatStudio';import {methods} from './placement';
import {ConnectedStage} from './ConnectedStage';
import {useEffect,useRef,useState} from 'react';
import {EventWorkspace} from '../app/EventWorkspace';
import type {EventTab} from '../app/eventTypes';
import type {MultiStageController} from '../application/useMultiStageWorkspace';
import type {WorkspaceController} from '../components/ParticipantsPanel';
import {Modal} from '../components/Modal';
import {qualification} from '../composed/qualification';
import {groupTotals} from '../groupStage/engine';
import {calculateSwissStandings} from '../core/swiss/standings';
import {resolveBestOf} from '../core/scorekeeping/config';
import type {Tournament,Match} from '../domain/models';
import {appendFlow,flowSummary,rememberFlow,type Run} from './engine';
import type {Computed} from './flow.worker';
import type {Action,FlowEvent,Mode,DetailAction} from './plan';
import './flow.css';

const names:Record<Mode,string>={round:'模拟当前轮',all:'一键模拟整届赛事',stage:'模拟本阶段',winner:'录入单局胜者',next:'模拟下一局',match:'模拟整场',rematch:'确认重赛'};
const now=()=>new Date().toISOString();
import {Breakdown} from '../circuit/G2Panel';
const team=(run:Run,id:string|null)=>run.entries.find(p=>p.id===id)?.displayName??'待定';
const bestOf=(t:Tournament,m:Match)=>resolveBestOf(t.seriesConfig!,t.template,m.id);

function Standings({run}:{run:Run}){
  const s=run.stage;
  if(s.kind==='group'){
    const stats=groupTotals(s.view.group),q=qualification(s.view);
    return <div className="fl-grid">{s.view.group.groups.map(g=><section key={g.id} className="fl-pool">
      <b>{g.id} 组 · 前 {s.view.rules.perGroup[g.id]} 名晋级</b>
      {q.rows.filter(row=>row.groupId===g.id).map(row=>{
        const p=stats.find(x=>x.entryId===row.entryId)!;
        return <div className="fl-slot" key={p.entryId}><small>{row.rank}</small><span className="fl-grow">{team(run,row.entryId)}</span>
          <small>{p.wins} 胜 {p.losses} 负</small>{run.output.length>0&&row.qualifies&&<b>晋级</b>}</div>
      })}
    </section>)}</div>
  }
  if(s.kind==='swiss'){
    const st=s.view.event.swiss;
    const rows=calculateSwissStandings(st.entries,st.rounds,st.rules);
    return <div className="fl-grid">{rows.map(p=><div key={p.entryId} className="fl-slot">
      <span className="fl-grow">{team(run,p.entryId)}</span><small>{p.wins} 胜 {p.losses} 负</small>
      <b>{p.status==='qualified'?'晋级':p.status==='eliminated'?'淘汰':'在赛'}</b></div>)}</div>
  }
  return null;
}
function Fixtures({run,t,open}:{run:Run;t:Tournament;open?:(m:Match)=>void}){
  const matches=new Map(t.matches.map(m=>[m.id,m]));
  return <div className="fl-grid">{t.template.stages.flatMap(stage=>stage.rounds.map(round=>
    <section className="fl-round" key={stage.id+round.id}>
      <h4>{t.template.stages.length>1&&stage.name+' · '}{round.name}</h4>
      {round.matchIds.map(id=>{
        const m=matches.get(id)!;
        const playable=m.status==='ready'||m.status==='pending';
        return <button className="fl-match" disabled={!open||!playable} key={id} onClick={()=>open?.(m)}>
          <small>BO{bestOf(t,m)} · {m.status==='completed'?'已结束':m.status==='blocked'?'待晋级':m.result?'继续比赛':'开始比赛'}</small>
          {m.entryIds.map((pid,i)=><span key={i} className={pid&&m.result?.decision.status==='decided'&&m.result.decision.winnerEntryId===pid?'fl-won':''}>
            <span>{team(run,pid)}</span><b>{String(m.result?.payload[i?'right':'left']??'–')}</b></span>)}
        </button>
      })}
    </section>))}</div>
}
function Results({run,champion}:{run:Run;champion:boolean}){
  return run.output.length?<div className="fl-summary fl-line"><b>{champion?'冠军':'晋级名单 · '+run.output.length+' 队'}</b>
    {run.output.map(p=><span key={p.id}>{p.displayName}</span>)}</div>:null
}
type Props={event:FlowEvent;store:MultiStageController;legacyStore:WorkspaceController;onSwitch:(key:string)=>void;onBack:()=>void;onArchive:()=>void};
export function FlowWorkspace({event,store,legacyStore,onBack,onArchive,onSwitch}:Props){
  const [tab,setTab]=useState<EventTab>('stage'),[viewed,setViewed]=useState<number|null>(null);
  const [quickBusy,setQuickBusy]=useState(false);
  const [busy,setBusy]=useState(false),[review,setReview]=useState<Action|'lock'|null>(null);
  const worker=useRef<Worker|null>(null);
  useEffect(()=>()=>worker.current?.terminate(),[]);
  const v=flowSummary(event),last=v.runs.at(-1)!,run=v.runs[viewed??last.index]??last;
  const current=run===last,s=run.stage;
  const source=v.plan.rows[run.index]!;
  const stageRoster=(row:typeof source)=>event.entries.slice(row.start,row.start+row.direct);
  const pending=s.kind==='swiss'?s.pending:null;
  const locked=!!event.lockedAt||store.blocked;
  const playable=current&&v.needs===undefined&&!v.waiting&&!locked&&!v.done&&!busy&&!pending;
  const cancel=()=>{worker.current?.terminate();worker.current=null;setBusy(false)};
  async function save(next:FlowEvent){
    const ok=await store.update(m=>{
      const existing=m.composedEvents?.find(e=>e.id===event.id);
      if(!existing||JSON.stringify(existing)!==JSON.stringify(event))throw Error('赛事已变化，请重新打开后操作。');
      return {...m,composedEvents:m.composedEvents!.map(e=>e===existing?next:e)};
    },next.lockedAt?'赛事已锁定':'赛程已更新。');
    if(ok)setViewed(null);
    setBusy(false);
    return ok;
  }
  async function commitDetail(action:DetailAction){
    if(locked||busy||!current||v.needs!==undefined||v.waiting||pending)return false;
    setBusy(true);store.reportError('');
    try{return await save(appendFlow(event,action))}
    catch(error){setBusy(false);store.reportError((error as Error).message);return false}
  }
  function submit(action:Action|'lock'){
    if(locked||busy)return;
    setReview(null);setBusy(true);
    if(action==='lock'){
      const next={...event,lockedAt:now()};
      rememberFlow(next,v);void save(next);return;
    }
    try{
      const w=worker.current??=new Worker(new URL('./flow.worker.ts',import.meta.url),{type:'module'});
      w.onerror=()=>{cancel();store.reportError('后台计算失败，本次操作未写入。')};
      w.onmessage=({data}:MessageEvent<Computed>)=>{
        if('error' in data){setBusy(false);store.reportError(data.error);return}
        rememberFlow(data.next,data.view);void save(data.next);
      };
      w.postMessage({event,action});
    }catch(error){cancel();store.reportError((error as Error).message)}
  }
  function play(mode:Mode,winner?:string,matchId?:string){
    const action:Action={type:'play',mode,at:now(),seed:crypto.getRandomValues(new Uint32Array(1))[0]!,
      ...(matchId?{match:matchId}:{}),...(winner?{winner}:{})};
    if(mode==='stage'||mode==='all')setReview(action);
    else submit(action);
  }
  return <EventWorkspace family="legacy" composed={event} store={legacyStore} swissStore={store} tab={tab} onTab={setTab} onBack={onBack} onArchive={onArchive} onSwitch={onSwitch}>
    <div className="flow page-stack">
      {store.error&&<p className="warning-notice" role="alert">{store.error}</p>}
      {busy&&<p role="status">正在后台计算并保存，请稍候…</p>}
      {(tab==='stage'||tab==='settings')&&run.parts[0]?.simulationConfig?.form?.g2&&<Breakdown frame={run.parts[0].simulationConfig.form.g2} entries={run.entries} title={'G2+ · 第 '+(run.index+1)+' 阶段参赛实力'}/>}
      {tab==='stage'&&<>
        <nav inert={quickBusy} aria-label="阶段进度" className="fl-line fl-chips">{v.plan.rows.map((r,i)=>
          <button key={i} disabled={!v.runs[i]} aria-pressed={i===run.index} onClick={()=>setViewed(i===last.index?null:i)}>
            {i+1} · {r.title}　{r.input} 进 {r.output}<small>{v.runs[i]?.output.length?'已完成':i===last.index?'当前':'待生成'}</small>
          </button>)}</nav>
        {!current?<div className="fl-line"><span>正在回看已完成的阶段</span><button onClick={()=>setViewed(null)}>返回最新阶段</button></div>:
          <div className="fl-line" inert={quickBusy}>
            {v.needs===undefined&&!v.done&&!pending&&!v.waiting&&<>{s.kind==='group'&&<button disabled={!playable} onClick={()=>play('round')}>模拟当前轮</button>}<button className="primary-button" disabled={!playable} onClick={()=>play('stage')}>模拟本阶段</button>
              <button disabled={!playable} onClick={()=>play('all')}>一键模拟整届赛事</button></>}
            {event.lockedAt?<b>已锁定</b>:<button disabled={busy||locked||v.undo===undefined} onClick={()=>setReview({type:'undo',target:v.undo!,at:now()})}>撤销上一步</button>}
            {v.done&&!event.lockedAt&&<button disabled={busy||locked} onClick={()=>setReview('lock')}>锁定赛事</button>}
          </div>}
        {current&&v.needs!==undefined&&<p className="warning-notice">第 {v.needs+1} 阶段直邀待定。请到「赛事体系 → 资格管理」补齐并确认名单。此前赛果已保留。</p>}
        {current&&v.waiting&&<WaitingSeats key={v.waiting.index} waiting={v.waiting} spec={event.plan.stages[v.waiting.index]!} disabled={busy||locked} submit={submit}/>}
        {pending&&<div className="warning-notice">同战绩配对无法避开以下重赛
          {pending.repeatedPairs.map(([a,b])=><p key={a}>{team(run,a)} 对 {team(run,b)}</p>)}
          <button disabled={busy||locked} onClick={()=>play('rematch')}>确认重赛</button></div>}
        {run.index>0&&source.direct>0&&<div className="fl-arrival">
          <b>晋级 {source.advanced} 队 ＋ 直邀 {source.direct} 队，共 {source.input} 队</b>
          <div className="fl-line"><small>本阶段直邀</small>{stageRoster(source).map(p=><span key={p.id}>{p.displayName}</span>)}</div>
        </div>}
        <Results run={run} champion={current&&!!v.winner}/>
        {event.plan.stages[run.index]?.byeFirst&&<div className="fl-arrival"><b>各组第一直通第二次瑞士轮，其余晋级队参加第一次瑞士轮。</b></div>}
        <ConnectedStage onRunning={setQuickBusy} event={event} save={async next=>{if(!playable)return false;setBusy(true);return save(next)}} key={run.index+'-'+run.parts.length} run={run} store={store} playable={playable} play={play} take={source.output} commit={commitDetail}
          readonlyReason={locked?'赛事已锁定或存档不可写，可查看逐局记录与历史。':!current||v.waiting||v.needs!==undefined?'后续阶段已生成，本阶段仅供回看。':pending?'请先确认重赛。':busy?'正在保存…':v.done&&s.kind!=='knockout'?'本阶段已结束，可查看逐局记录与历史。':''}/>
      </>}
      {tab==='overview'&&<>
        <Results run={last} champion={!!v.winner}/>
        <h3>晋级路线</h3>
        {v.plan.rows.map((row,i)=><div key={i} className="fl-line fl-step"><b className="fl-num">{i+1}</b>
          <strong className="fl-grow">{row.title} · {row.input} 进 {row.output}{i>0&&row.direct>0&&<small>　晋级 {row.advanced} ＋ 直邀 {row.direct}</small>}</strong><span>{row.matches} 场（加赛另计）</span>
          <button disabled={!v.runs[i]} onClick={()=>{setViewed(i);setTab('stage')}}>{v.runs[i]?'查看阶段':'待生成'}</button></div>)}
      </>}
      {tab==='data'&&<>
        {v.runs.map(r=><section className="fl-step" key={r.index}><h3>第 {r.index+1} 阶段 · {v.plan.rows[r.index]!.title}</h3>
          <Results run={r} champion={r===last&&!!v.winner}/><Standings run={r}/>
          <details><summary>全部对阵与比分</summary>{r.parts.map((part,i)=><Fixtures run={r} t={part} key={i}/>)}</details></section>)}
        <details><summary>操作记录 · {event.actions.length}</summary>{event.actions.map((a,i)=><p key={i}>#{i+1}　{new Date(a.at).toLocaleString()}　{a.type==='undo'?'撤销 #'+(a.target+1):a.type==='config'?'更新实力':a.type==='detail'?({score:'逐局计分','game-undo':'撤销模拟小局','game-next':'模拟下一局',batch:'模拟操作',strength:'调整阶段实力'}[a.request.kind]+' · '+a.match):a.type==='quick'?'小组快速模拟 · '+a.ids.length+' 场':a.type==='place'?'确认阶段落位'+(a.relax?'（已放宽限制）':''):names[a.mode]}</p>)}</details>
      </>}
      {tab==='settings'&&<>
        <h3>本届赛制</h3><small>创建后固定各阶段与晋级规则。可在创建赛事时调整预设。</small>
        {event.plan.stages.map((p,i)=><div key={i} className="fl-line fl-step">
          <b>{i+1} · {v.plan.rows[i]!.title}</b><span>{p.kind==='group'?p.groups+' 组，每组前 '+p.take+' 名':v.plan.rows[i]!.input+' 进 '+v.plan.rows[i]!.output}</span>
          <span>BO{p.bo}{p.kind==='swiss'?' · 决定轮 BO'+p.decisive:i===v.plan.rows.length-1&&v.plan.championship?' · 总决赛 BO'+p.decisive:''}</span>
          <span>{p.placement?methods[p.placement.method]:p.draw?'随机抽签':i?'按晋级顺序':'手动排位'}</span>
        </div>)}
        <h3>参赛名单与初始实力</h3>
        {v.plan.rows.map((row,i)=>row.direct>0&&<section className="fl-step" key={i}>
          <b>第 {i+1} 阶段 · {row.title} · {i?'直邀':'首发'} {row.direct} 队</b>
          <div className="fl-grid">{stageRoster(row).length<row.direct&&<small>直邀待定</small>}{stageRoster(row).map(p=><div key={p.id} className="fl-slot"><span className="fl-grow">{p.displayName}</span><b>{Math.round(v.config.ratings[p.id]??1500)}</b></div>)}</div>
        </section>)}
      </>}
    </div>
    {review&&<Modal title={review==='lock'?'锁定赛事':review.type==='undo'?'撤销上一步':'确认模拟'} onCancel={()=>setReview(null)}>
      <p>{review==='lock'?'锁定后不可修改或删除本届赛事。':review.type==='undo'?'撤销最近一次操作。若为批量模拟，将整批撤销并退回依赖它的后续阶段。':
        (review.type==='play'&&review.mode==='all'?'模拟剩余全部阶段。':'模拟至本阶段结束，并生成下一阶段对阵。')+'遇到必须确认的重赛或单批满 128 场时暂停，可继续模拟。'}</p>
      <div className="dialog-actions"><button onClick={()=>setReview(null)}>取消</button><button className="primary-button" onClick={()=>submit(review)}>
        {review==='lock'?'确认锁定':review.type==='undo'?'确认撤销':'开始模拟'}</button></div>
    </Modal>}
  </EventWorkspace>
}
