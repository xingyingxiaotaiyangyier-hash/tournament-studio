import {GroupQuick} from './GroupQuick';
import type {FlowEvent} from './plan';
import {useState} from 'react';
import {StageShell,SidePanel} from '../components/stage/StagePanel';
import {SwissStageBoard} from '../components/stage/SwissStageBoard';
import {BracketPreview} from '../components/BracketPreview';
import {SymmetricBracket} from '../components/SymmetricBracket';
import {GroupTable} from '../composed/GroupTable';
import {GroupResults} from '../composed/GroupResults';
import {qualification} from '../composed/qualification';
import type {MultiStageController} from '../application/useMultiStageWorkspace';
import {BracketMatchDetail} from '../components/stage/BracketMatchDetail';
import {BracketStageSide} from '../components/stage/StageSide';
import {MultiStageSimulation} from '../components/MultiStageSimulation';
import {lastGameUndoError} from '../application/simulation';
import type {PanelSave} from '../application/panelActions';
import {swissMatchBo} from '../application/swissBo';
import type {Run} from './engine';
import type {Mode,DetailAction} from './plan';

export function ConnectedStage({run,store,playable,play,take,readonlyReason,commit,event,save,onRunning}:{
 onRunning:(value:boolean)=>void;event:FlowEvent;save:(next:FlowEvent)=>Promise<boolean>;readonlyReason:string;commit:(a:DetailAction)=>Promise<boolean>;
 run:Run;store:MultiStageController;playable:boolean;take:number;
 play:(mode:Mode,winner?:string,matchId?:string)=>void;
}){
 const [picked,select]=useState(''),[groupId,setGroup]=useState(''),[review,show]=useState<number|null>(null);
 const s=run.stage,latest=run.parts.length-1,index=review!==null&&run.parts[review]?review:latest;
 const t=run.parts[index]!,match=t.matches.find(m=>m.id===picked);
 const next=t.matches.find(m=>m.status==='ready'||m.status==='pending');
 const group=s.kind==='group'?(index?s.view.tiebreaks[index-1]:s.view.group):null;
 const active=group?.groups.find(g=>g.id===groupId)??group?.groups[0];
 const name=(id:string|null)=>t.entries.find(e=>e.id===id)?.displayName??'待定';
 const live=index===latest&&playable;
 const choose=(id:string)=>{select(id);if(group)setGroup(group.groups.find(g=>t.matches.find(m=>m.id===id)?.roundId.startsWith(g.id+':round:'))?.id??'')};
 const [filter,chooseRound]=useState('');
 const rounds=active?t.template.stages.find(st=>st.id===active.id)?.rounds??[]:[];
 const target=rounds.find(r=>r.id===filter);
 const list=<section className="panel-card"><h2>比赛赛程</h2>{!!rounds.length&&<select aria-label="查看比赛轮次" value={target?.id??""} onChange={e=>chooseRound(e.target.value)}><option value="">全部轮次</option>{rounds.map(r=><option key={r.id} value={r.id}>{r.name}</option>)}</select>}<div className="combo-matches">
  {t.matches.filter(m=>(!active||m.roundId.startsWith(active.id+':round:'))&&(!target||m.roundId===target.id)).map(m=><button className={m.id===picked?'is-active':''} key={m.id} onClick={()=>choose(m.id)}>
    <small>{m.id} · {m.status==='completed'?'已完成':m.status==='blocked'?'等待前序':m.result?'进行中':'待进行'}</small>
    <strong>{m.entryIds.map(name).join(' vs ')}</strong><b>{m.result?String(m.result.payload.left)+' : '+String(m.result.payload.right):'— : —'}</b>
  </button>)}
 </div></section>;
 const board=s.kind==='swiss'?<SwissStageBoard connected source={s.source} view={s.view} store={store}
    selected={match?{round:index+1,matchId:match.id}:null} onSelect={sel=>{show(sel?sel.round-1:null);select(sel?.matchId??'')}}/>:
  s.kind==='group'&&group?<div className="page-stack combo-workspace">
    {latest>0&&<nav className="dialog-actions">{run.parts.map((_,i)=><button key={i} className={i===index?'sg-current':''} onClick={()=>{show(i);select('');setGroup('')}}>{i?'循环加赛 '+i:'小组赛'}</button>)}</nav>}
    {run.output.length>0&&index===0&&<GroupResults view={s.view} rows={qualification(s.view).rows}/>}
    <GroupTable group={group} groupId={groupId} view={s.view} isTie={index>0} done={!!run.output.length||latest>0} standalone choose={id=>{setGroup(id);select('')}}/>{list}
  </div>:
  take===1?<BracketPreview tournament={t} onSelect={select} selectedId={picked}/>:
  take===8&&[16,32].includes(t.entries.length)?<SymmetricBracket partial template={t.template} tournament={t} selectedId={picked} onSelect={select}/>:list;
 const close=()=>{select('');if(!group){show(null);setGroup('')}};
 const reason=readonlyReason||(index!==latest?'本轮已封存，可查看逐局记录与历史。':'');
 const savePanel:PanelSave=async(request,baseline)=>{
   if(reason||!match)return false;
   if(JSON.stringify(t)!==baseline){store.reportError('比赛已变化，请重新预览。');return false}
   return commit({type:'detail',request,match:match.id,stage:run.index,part:index,at:request.at,
     seed:crypto.getRandomValues(new Uint32Array(1))[0]!});
 };
 const classic=s.kind==='knockout'&&take===1;
 const overview=classic?<BracketStageSide tournament={t} onSelect={choose}/>:<SidePanel eyebrow="STAGE OVERVIEW" title={s.kind==='group'?'小组赛概况':s.kind==='swiss'?'瑞士轮概况':'晋级赛概况'}>
   <div className="combo-detail combo-workspace">
    <p>已完成 {t.matches.filter(m=>m.status==='completed').length} / {t.matches.length} 场</p>
    {next&&live&&<button className="primary-button" onClick={()=>choose(next.id)}>下一场待进行比赛</button>}
    <p>选择一场比赛查看比分与逐局记录。</p>
   </div>
 </SidePanel>;
 const round=match&&t.template.stages.flatMap(st=>st.rounds).find(r=>r.id===match.roundId);
 const heading=match&&s.kind==='knockout'&&t.template.id==='flow-single'&&round?.matchIds.length===4&&take===1?'淘汰赛 · 四分之一决赛':
   match&&s.kind==='swiss'?'瑞士轮 · 第 '+(index+1)+' 轮 · '+(swissMatchBo(s.source,s.view,index+1,match.id).decisive?'决定轮':'普通轮'):
   s.kind==='group'?(index?'循环加赛 '+index:'小组赛')+' · '+(active?.id??'')+' 组 · '+(round?.name??''):undefined;
 const side=!match?overview:<BracketMatchDetail key={t.id+':'+match.id} tournament={t} matchId={match.id} onClose={close}
   store={{blocked:!!reason,error:store.error,reportError:store.reportError}} heading={heading} savePanel={savePanel} readOnly={reason}
   label={s.kind==='swiss'?'第 '+(t.matches.indexOf(match)+1)+' 场':undefined}
   simulation={s.kind!=='knockout'?<MultiStageSimulation tournament={t} matchId={match.id} store={store} disabled={!!reason}
     adapter={{strength:null,canUndo:!lastGameUndoError(t,match.id),run:mode=>{
       if(mode==='undo')void savePanel({kind:'game-undo',seed:0,at:new Date().toISOString()},JSON.stringify(t));
       else play(mode,undefined,match.id);
     }}}/>:undefined}/>;
 if(s.kind==='group'&&group&&index===latest&&!run.output.length){
   return <>{latest>0&&<nav className="dialog-actions">{run.parts.map((_,i)=><button key={i} className={i===index?'sg-current':''} onClick={()=>{show(i);select('');setGroup('')}}>{i?'循环加赛 '+i:'小组赛'}</button>)}</nav>}
   <GroupQuick onRunning={onRunning} key={t.id} t={t} view={s.view} stage={run.index} part={index} event={event} groupId={active!.id}
     pick={(g,id)=>{setGroup(g);select(id)}} disabled={!live||!!reason} detail={match?side:null}
     save={v=>Array.isArray(v)?Promise.resolve(false):save(v)} report={store.reportError}/>
   </>
 }
 return <StageShell main={board} side={side} sidePosition={!match&&(s.kind==='swiss'||t.template.stages.some(st=>st.id==='losers'))?'below':'right'}/>;
}
