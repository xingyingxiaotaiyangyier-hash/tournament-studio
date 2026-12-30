import {createLeague} from '../circuit/league';
import {it,expect} from 'vitest';
import {register} from './register';
import {shortcuts,startingPlan} from './QuickBuild';
import {emptyWorkspace} from '../infrastructure/storage';
import {emptyMultiStageWorkspace} from '../infrastructure/multiStageStorage';
import {insertComposed} from '../composed/storage';
import {bundle,parseBundle} from '../circuit/data';
import {appendFlow,flowSummary} from './engine';
import {resolveBestOf} from '../core/scorekeeping/config';
import type {Plan} from './plan';
import {replaySwissEvent} from '../application/swissActions';
function setup(plan:Plan){
 const w=emptyWorkspace();
 w.participants=Array.from({length:plan.size},(_,i)=>({id:'t'+i,name:'队伍'+i,attributes:{},extensions:{}}));
 const ids=w.participants.map(t=>t.id);
 const result=register(w,ids,'测试',plan,72,{version:2,mode:'strength',ratings:Object.fromEntries(ids.map((id,i)=>[id,1500+i]))},'');
 return {w,result};
}
it('offers only the ten requested shortcuts',()=>{
 expect(shortcuts).toHaveLength(10);
 expect(shortcuts.every(([n])=>!n.includes('自由组合')&&!n.includes('10 队'))).toBe(true);
});
it.each(shortcuts)('%s retains the classic event type where supported',(name,_type,_description,_k,_icon,plan)=>{
 const {w,result}=setup(plan);
 if(plan.stages[0]!.kind==='group'||plan.stages[0]!.kind==='swiss'){
   if(name==='独立瑞士轮'){
     if(result.kind!=='swiss')throw Error(name);
     expect(result.event.standalone).toBe(true);
     expect(replaySwissEvent(result.event).event.swiss.rounds[0]!.matches.length).toBe(8);
   }else{
     if(result.kind!=='composed')throw Error(name);
     expect(result.event.kind).toBe(plan.stages.length===1?'composed-event':'flow-event');
   }
 }else{
   if(result.kind!=='legacy')throw Error(name);
   const t=result.create(w).tournaments.at(-1)!;
   expect(resolveBestOf(t.seriesConfig!,t.template,t.matches[0]!.id)).toBe(7);
   expect(Object.values(t.seriesConfig!.matchBestOf)).toEqual([9]);
   for(const e of t.entries)expect(t.simulationConfig!.ratings[e.id]).toBe(1500+Number(e.participantId.slice(1)));
 }
});
it('retains direct entrants, ranking and classic eight-team stage across both backup formats',()=>{
 const plan=structuredClone(startingPlan);plan.stages[0]!.ranking='difference';
 const {w,result}=setup(plan);
 if(result.kind!=='composed'||result.event.kind!=='flow-event')throw Error('expected flow');
 let event=result.event;
 for(let seed=1;seed<10&&!flowSummary(event).done;seed++){
   const last=flowSummary(event).runs.at(-1)!.stage;
   event=appendFlow(event,{type:'play',mode:last.kind==='swiss'&&last.pending?'rematch':'all',at:event.createdAt,seed});
 }
 const state=insertComposed(emptyMultiStageWorkspace(),event);
 for(const raw of [bundle(w,state,{version:2,archive:[],leagues:[createLeague("巡回赛")]},event.createdAt),bundle(w,state,{version:1,archive:[],leagues:[]},event.createdAt)]){
   const e=parseBundle(raw).data.multiStage!.composedEvents![0]!;
   if(e.kind!=='flow-event')throw Error('expected flow');
   const v=flowSummary(e);
   expect(v.done).toBe(true);expect(v.runs).toHaveLength(3);
   expect(v.runs[1]!.entries.filter(entry=>+entry.id.slice(1)>=16)).toHaveLength(8);
   expect(v.runs[2]!.parts[0]!.template.id).toBe('modified-double-elimination-8-a');
   expect(e.plan.stages[0]!.ranking).toBe('difference');
 }
});
