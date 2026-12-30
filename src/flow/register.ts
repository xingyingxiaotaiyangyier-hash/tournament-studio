import {stableConfig} from '../circuit/form';
import {g2Config,type Year} from '../circuit/g2';
import type {Workspace,TournamentEntry} from '../domain/models';
import {createRegisteredTournament} from '../application/actions';
import {createSwissEvent,appendSwissAction} from '../application/swissActions';
import {configureSimulation} from '../application/strengthSettings';
import {championshipSeriesConfig,defaultSeriesConfig} from '../core/scorekeeping/config';
import type {SimulationConfig} from '../core/strength';
import {singleElimination8} from '../templates/single-elimination-8';
import {modifiedDoubleElimination8A} from '../templates/modified-double-elimination-8-a';
import {largeKnockoutTemplate,type LargeKnockoutChoice} from '../templates/large-knockout';
import {createComposed} from '../composed/registration';
import {createFlow} from './engine';
import {splitGroups,seats,analyze,type Plan} from './plan';

// Standard events retain the original workspaces, score history and archive formats.
// Only sequences requiring an explicit hand-off are stored as flow events.
export function register(w:Workspace,ids:string[],name:string,plan:Plan,seed:number,config:SimulationConfig,regionId:string,season?:Year,stableId?:string){
 const id=crypto.randomUUID(),at=new Date().toISOString(),first=plan.stages[0]!,second=plan.stages[1];
 const issue=analyze(plan).error;
 if(issue||!name.trim()||ids.length!==plan.size||new Set(ids).size!==ids.length)throw Error(issue||'请核对赛事名称和报名名单。');
 const region=w.regions?.find(r=>r.id===regionId&&!r.archivedAt);
 if(regionId&&!region)throw Error('所选赛区已变化。');
 const players=ids.map((pid,i)=>{
   const p=w.participants.find(t=>t.id===pid);
   if(!p||region&&p.regionId!==region.id)throw Error('参赛队伍已变化，请重新选择。');
   return {id:pid,participantId:pid,displayName:p.name,seed:i+1};
 });
 const ordered=seats(players,first,seed);
 const simulation=(entries:Pick<TournamentEntry,'id'|'participantId'>[]):SimulationConfig=>config.mode==='strength'
   ?season?g2Config(entries,season.seed.slice(0,season.seed.lastIndexOf('/'))+'/'+id,season)
     :stableConfig(entries,config.ratings,(stableId??'solo')+'/'+id)
   :({
   version:2,mode:config.mode,ratings:Object.fromEntries(entries.map(e=>[e.id,config.ratings[e.participantId]??1500])),
   grades:Object.fromEntries(entries.map(e=>[e.id,config.grades?.[e.participantId]??'B']))});
 if(!second&&first.kind==='group'&&!first.priority&&!first.cycles){
   const groups=splitGroups(ordered,first.groups).map(g=>({id:g.id,participantIds:g.entryIds}));
   const entries=groups.flatMap(g=>g.participantIds).map((participantId,i)=>({id:id+':entry:'+(i+1),participantId}));
   const event=createComposed(w,{id,at,name,groups,standalone:true,playoffs:null,regionSeeds:{},scoring:{mode:'bo',bestOf:first.bo},
     rules:{points:null,boRanking:first.ranking??'wins',perGroup:Object.fromEntries(groups.map(g=>[g.id,first.take]))},simulation:simulation(entries)});
   return {kind:'composed' as const,event};
 }
 if(!second&&first.kind==='swiss'){
   const people=ordered.map(e=>w.participants.find(p=>p.id===e.id)!);
   let event=createSwissEvent(id,name,people,'winner',{...structuredClone(defaultSeriesConfig),defaultBestOf:first.bo},at,
     {normal:first.bo,decisive:first.decisive},ids.length as 8|16,region,w.regions,true);
   event=appendSwissAction(event,0,{type:'simulation-configure',config:simulation(event.entries),at});
   const pairings=event.entries.slice(0,ids.length/2).map((e,i)=>({matchId:id+':R1M'+(i+1),entryIds:[e.id,event.entries[ids.length-1-i]!.id] as [string,string]}));
   event=appendSwissAction(event,1,{type:'draw',proposal:{id:id+':draw1',roundNumber:1,baseRevision:0,createdAt:at,method:'manual',pairings}});
   return {kind:'swiss' as const,event};
 }
 const large=ids.length===16||ids.length===32;
 const hybrid=large&&plan.stages.length===2&&first.kind==='single'&&first.take===8&&second?.kind==='double'&&!second.placement&&!second.invites&&second.draw;
 if(hybrid||!second&&((first.kind==='single'&&first.take===1&&(large||ids.length===8))||(first.kind==='double'&&ids.length===8))){
   const template=large?largeKnockoutTemplate((ids.length+(hybrid?'-hybrid':'')) as LargeKnockoutChoice,seed):first.kind==='double'?modifiedDoubleElimination8A:singleElimination8;
   const series=championshipSeriesConfig(template),last=second??first;
   series.defaultBestOf=last.bo;
   if(hybrid)series.stageBestOf.qualifier=first.bo;
   for(const key of Object.keys(series.matchBestOf))series.matchBestOf[key]=last.decisive;
   const create=(state:Workspace)=>{
     const next=createRegisteredTournament(state,id,name,at,series,template,'winner',{participantIds:ordered.map(e=>e.id),region,...(large?{drawSeed:seed}:{})});
     const t=next.tournaments.at(-1)!;
     next.tournaments[next.tournaments.length-1]=configureSimulation(t,simulation(t.entries),at);
     return next;
   };
   return {kind:'legacy' as const,create};
 }
 // A flag on new registrations keeps historic match IDs stable when replaying earlier saves.
 const linked={...plan,stages:plan.stages.map(s=>s.kind==='single'?{...s,classic:true as const}:s)};
 return {kind:'composed' as const,event:createFlow(w,ids,name,linked,seed,simulation(players),id,at)};
}
