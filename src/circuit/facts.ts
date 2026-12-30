import {g2Config,matchSnapshot} from './g2';
import {appendFlow,flowSummary} from '../flow/engine';
import {swissProjection} from '../application/swissStage';
import {qualification} from '../composed/qualification';
import {composedSummary} from '../composed/summary';
import {isCommitted} from '../infrastructure/liveWorkspace';
import type {Tournament,TournamentEntry,Workspace} from '../domain/models';
import type {MultiStageWorkspace} from '../domain/swissEvent';
import type {SimulationConfig} from '../core/strength';
import type {ScoredGame} from '../core/scorekeeping/types';
import {champion} from '../core/engine';
import {appendSwissAction,replaySwissEvent} from '../application/swissActions';
import {appendComposed,replayComposed} from '../composed/engine';
import {replayGroupStage} from '../groupStage/engine';
import {forms,outcome,stableConfig} from './form';
import {seed,type Fact,type League} from './league';

function summarize(family:Fact['family'],source:{id:string;name:string;createdAt:string;lockedAt?:string},entries:TournamentEntry[],stages:Tournament[],final?:Tournament|null,cfg=stages[0]?.simulationConfig):Fact{
  const champ=final&&champion(final)?.participantId;
  const byEntry=new Map(entries.map(e=>[e.id,e.participantId]));
  const live:Record<string,number>=Object.create(null);
  const g2=cfg?.form?.g2?structuredClone(cfg.form.g2):undefined;
  const results:Fact['results']=[];
  for(const t of stages){
    const last=forms(t,undefined,(m,bo,left,right)=>{
      const [a,b]=m.result!.entryIds;
      const games=m.result!.payload.games as unknown as ScoredGame[]|undefined;
      const origins=new Set(games?.length?games.map(g=>g.history.at(-1)?.origin??'manual'):[m.result!.origin]);
      results.push({a:byEntry.get(a)!,b:byEntry.get(b)!,y:outcome(m)!,bo,
        origin:origins.size>1?'混合':origins.has('simulation')?'模拟':'手动',
        score:[Number(m.result!.payload.left),Number(m.result!.payload.right)],
        games:games?.map(g=>g.input.mode==='winner'?(byEntry.get(g.input.winnerEntryId??'')??''):JSON.stringify(g.input)),
        stage:t.id,match:m.id,offset:[left,right]});
    });
    if(g2){
      const frame=matchSnapshot(t);
      if(frame)for(const e of t.entries)g2.rows[e.id]=frame.rows[e.id]!;
      if(t.template.id.startsWith('hybrid-double-'))for(const m of t.matches)if(m.entryIds.every(Boolean)&&!t.template.stages[0]!.rounds.some(r=>r.matchIds.includes(m.id))){
        const rows=matchSnapshot(t,m.id)!.rows;
        for(const id of m.entryIds)if(id)g2.rows[id]=rows[id]!;
      }
    }
    Object.assign(live,last);
  }
  return {...(g2?{g2}:{}),id:source.id,name:source.name,date:source.createdAt,family,locked:!!source.lockedAt,done:!!champ,champ:champ||undefined,seed:cfg?.form?.seed,
    started:stages.some(t=>t.matches.some(m=>m.result!==null)),results,
    teams:entries.map(e=>({id:e.participantId,entry:e.id,name:e.displayName,r:cfg?.ratings[e.id]??1500,form:live[e.id]??0}))};
}
const summaries=new WeakMap<object,Fact>();
export function factsFor(w:Workspace,m:MultiStageWorkspace,archive:Fact[]=[]){
  const facts=new Map(archive.map(f=>[f.id,f]));
  function save(source:{id:string},fact:Fact){
    if(isCommitted(source))summaries.set(source,fact);
    facts.set(source.id,fact);
  }
  for(const t of w.tournaments)save(t,summaries.get(t)??summarize('legacy',t,t.entries,[t],t));
  for(const e of m.events){
    const existing=summaries.get(e);if(existing){facts.set(e.id,existing);continue}
    const v=replaySwissEvent(e),final='tournament' in v.event.playoffs?v.event.playoffs.tournament:null;
    const stages=Object.values(v.roundTournaments??{});
    if(final)stages.push(final);
    const fact=summarize('swiss',e,e.entries,stages,final,v.simulationConfig);
    if(e.standalone && v.event.swiss.status==='completed'){
      const {qualifiers}=swissProjection(v.event.swiss);
      fact.done=true;
      const records=new Map<string,string[]>();
      for(const q of qualifiers){
        const group=q.wins+' 胜 '+q.losses+' 负';
        const teams=records.get(group)??[];
        teams.push(q.participantId);
        records.set(group,teams);
      }
      fact.qualifiers=Array.from(records,([group,teams])=>({group,teams}));
    }
    save(e,fact);
  }
  for(const e of m.composedEvents??[]){
    const existing=summaries.get(e);if(existing){facts.set(e.id,existing);continue}
    if(e.kind==='flow-event'){
      const v=flowSummary(e),last=v.runs.at(-1)!;
      const fact=summarize('composed',e,e.entries,v.runs.flatMap(r=>r.parts),v.winner?last.parts[0]:null,v.config);
      fact.done=v.done;
      if(v.done&&!v.winner){
        const s=last.stage;
        if(s.kind==='group'){
          const q=qualification(s.view);
          fact.qualifiers=s.view.group.groups.map(g=>({group:g.id,teams:q.rows.filter(r=>r.groupId===g.id&&r.qualifies).map(r=>r.entryId)}));
        }else fact.qualifiers=[{group:'晋级',teams:last.output.map(p=>p.participantId)}];
      }
      save(e,fact);continue;
    }
    const v=replayComposed(e),stages=[v.group,...v.tiebreaks].map(g=>replayGroupStage(g).tournament);
    if(v.tournament)stages.push(v.tournament);
    const fact=summarize('composed',e,e.group.entries,stages,v.tournament);
    if(e.standalone){
      const {done,ranks}=composedSummary(e);
      fact.done=done;
      if(done && ranks){
        const teams=new Map(fact.teams.map(t=>[t.entry,t.id]));
        fact.qualifiers=v.group.groups.map(g=>({group:g.id,teams:ranks.rows
          .filter(r=>r.groupId===g.id && r.qualifies).map(r=>teams.get(r.entryId)!)}));
      }
    }
    save(e,fact);
  }
  return facts;
}
export function ratingConfig(l:League,f:Fact,base:Map<string,number>):SimulationConfig{
  if(f.started||f.locked)throw Error('赛事已开始或锁定，无法修改赛前实力。');
  const season=l.seasons.find(s=>s.items.some(i=>i.id===f.id));
  if(season?.stable){
    if(f.teams.some(t=>!base.has(t.id)))throw Error('前期尚未结算，暂时不能载入本期实力。');
    return stableConfig(f.teams.map(t=>({id:t.entry,participantId:t.id})),Object.fromEntries(base),seed(l,f.id));
  }
  if(season?.g2)return g2Config(f.teams.map(t=>({id:t.entry,participantId:t.id})),seed(l,f.id),season.g2);
  return {version:1,mode:'strength',ratings:Object.fromEntries(f.teams.map(t=>[t.entry,base.get(t.id)!])),form:{seed:seed(l,f.id),active:l.form}};
}
export function applyMulti(m:MultiStageWorkspace,f:Fact,config:SimulationConfig,at=new Date().toISOString()):MultiStageWorkspace{
  if(f.family==='swiss')return {...m,events:m.events.map(e=>e.id===f.id?appendSwissAction(e,e.actions.length,{type:'simulation-configure',config,at}):e)};
  return {...m,composedEvents:m.composedEvents?.map(e=>{
    if(e.id!==f.id)return e;
    if(e.kind==='flow-event')return appendFlow(e,{type:'config',config,at});
    const v=replayComposed(e);
    if(e.standalone)return appendComposed(e,e.actions.length,{type:'group',action:{type:'configure-simulation',config,at}});
    if(!v.settings)throw Error('请先在组合赛事设置好晋级规则和八强赛制。');
    const next=appendComposed(e,e.actions.length,{type:'group',action:{type:'configure-simulation',config,at}});
    return appendComposed(next,next.actions.length,{type:'rules',rules:v.rules,playoffs:{...v.settings,simulation:config},at});
  })};
}
