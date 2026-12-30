import {reduceFact,automatic} from '../circuit/retention';
import {volumes} from '../infrastructure/volumes';
import {standings,createLeague} from '../circuit/league';
import type {Stores} from '../circuit/CircuitPage';
import {expect,it} from 'vitest';
import {createFlow,appendFlow,flowSummary} from './engine';
import {spec,type Plan} from './plan';
import {indices,solver} from './placement';
import {emptyWorkspace} from '../infrastructure/storage';
import {insertComposed} from '../composed/storage';
import {emptyMultiStageWorkspace} from '../infrastructure/multiStageStorage';
import {factsFor} from '../circuit/facts';
import {parseBundle,bundle} from '../circuit/data';
const at='2026-12-27T12:00:00Z';
const play={type:'play',seed:60,at,mode:'all'} as const;
function sample(plan:Plan){
 const w=emptyWorkspace(),ids=indices(plan.size).map(i=>'t'+i);
 w.participants=ids.map(id=>({id,name:id,attributes:{},extensions:{}}));
 const config={version:1 as const,mode:'strength' as const,ratings:Object.fromEntries(ids.map(id=>[id,1500]))};
 const e=createFlow(w,ids,'春季',plan,77,config,'test',at);
 return {w,e};
}
it.each(['double','gsl'])('%s groups feed 8 into classic double bracket',format=>{
 const {w,e}=sample({size:16,stages:[format==='gsl'?spec('gsl',4,2):{...spec('group',4,2),priority:'WDH',cycles:2},{...spec('double'),placement:{method:'cross',group:true}}]});
 const end=appendFlow(e,play),v=flowSummary(end);
 expect(v.done).toBe(true);
 const r=v.runs[0]!;
 expect(r.parts[0]!.matches).toHaveLength(format==='gsl'?20:48);
 expect(v.runs[1]!.parts[0]!.matches[0]!.entryIds).toEqual([r.output[0]!.id,r.output[5]!.id]);
 expect(v.runs[1]!.parts[0]!.matches).toHaveLength(14);
 if(format==='gsl')for(const p of r.output)expect(r.parts[0]!.matches.filter(m=>m.result?.decision.status==='decided'&&m.result.decision.winnerEntryId===p.id)).toHaveLength(2);
 const m=insertComposed(emptyMultiStageWorkspace(),end);
 expect(factsFor(w,m).get(e.id)?.champ).toBe(v.winner!.id);
 expect(parseBundle(bundle(w,m,{version:1,archive:[],leagues:[]})).data.multiStage!.composedEvents![0]).toEqual(end);
});
it('manual assignment pauses batch, checks duplicates, resumes and undoes',()=>{
 const {e}=sample({size:20,stages:[spec('group',4,1),{...spec('double'),invites:4,placement:{method:'wait'}}]});
 const step=appendFlow(e,play);
 expect(flowSummary(step).waiting?.ctx.teams).toHaveLength(8);
 const place={type:'place',stage:1,at,order:indices(8).reverse(),relax:false} as const;
 expect(()=>appendFlow(step,{...place,order:[0,0]})).toThrow();
 const resumed=appendFlow(step,place);
 expect(flowSummary(resumed).runs[1]!.entries[0]!.id).toBe('t19');
 expect(flowSummary(appendFlow(resumed,{type:'undo',target:1,at})).waiting).toBeDefined();
 expect(flowSummary(appendFlow(resumed,play)).done).toBe(true);
});
it('locked seed, four pots and region constraints',()=>{
 const teams=indices(16).map(i=>({id:String(i),displayName:String(i),regionId:String(i%4)}));
 const x=solver(spec('group',4,2),{method:'strength',count:4,locks:[0],order:indices(16),region:true},{teams,ratings:{}});
 const r=x.generate(19);
 expect(r[0]).toBe(0);expect(x.check(r)).toBe('');
 expect(x.check(indices(16))).toContain('同赛区');
});
it('round simulation stops before the return fixture',()=>{
 const {e}=sample({size:4,stages:[{...spec('group',1,2),priority:'WDH',cycles:2}]});
 expect(flowSummary(appendFlow(e,{...play,mode:'round'})).completed).toBe(2);
});
it('retention levels preserve series points, qualifier facts and full backup volumes',()=>{
 const {w,e}=sample({size:8,stages:[spec('gsl',2,2)]});
 const m=insertComposed(emptyMultiStageWorkspace(),appendFlow(e,play));
 const f=factsFor(w,m).get(e.id)!,l=createLeague('league');
 l.seasons[0]!.items.push({id:e.id,half:4,date:at,manual:false,level:'S'});
 const ref=standings(l,new Map([[e.id,f]])).ranking;
 expect(ref.length).toBe(8);
 for(const level of ['standard','compact','result'] as const){
  const a=reduceFact(f,level);
  expect(standings(l,new Map([[a.id,a]])).ranking).toEqual(ref);
  expect(!!a.results[0]!.games).toBe(level==='standard');
  expect(!!a.results[0]!.score).toBe(level!=='result');
  expect(a.qualifiers).toEqual(f.qualifiers);
 }
 const second=insertComposed(m,appendFlow({...e,id:'cup2'},play));
 const data=volumes({w,m:second,book:{leagues:[l],archive:[],version:1}},1);
 expect(data).toHaveLength(3);
 expect(data.map(x=>parseBundle(x).data.multiStage!.composedEvents?.length)).toEqual([1,1,0]);
 const stores={store:{state:w},multi:{state:second}} as unknown as Stores;
 const p={enabled:true,full:0,standard:2,after:'compact' as const};
 expect([...automatic(stores,p,{leagues:[l],archive:[],version:1}).keys()]).toEqual([e.id]);
 l.seasons[0]!.items[0]!.star=true;
 expect(automatic(stores,p,{leagues:[l],archive:[],version:1}).size).toBe(0);
});
it('unsatisfiable rules do not discard the qualifying stage',()=>{
 const {e}=sample({size:4,stages:[spec('group',1,2),{...spec('single'),placement:{method:'random',history:true}}]});
 const a=appendFlow(e,play),v=flowSummary(a);
 expect(v.runs).toHaveLength(1);expect(v.waiting?.issue).toBeTruthy();
 const request={type:'place',stage:1,order:[0,1],relax:false,at} as const;
 expect(()=>appendFlow(a,{...request,order:[0,1]})).toThrow();
 expect(flowSummary(appendFlow(a,{...request,order:[0,1],relax:true})).runs).toHaveLength(2);
});
it('seeded pairing is reproducible and actual rounds avoid listed pairs',()=>{
 const {e}=sample({size:16,stages:[spec('group',4,2),{...spec('double'),placement:{method:'tier',seed:147,count:2,group:true,avoid:[[0,5]]}}]});
 const a=appendFlow(e,play),v=flowSummary(a);
 expect(v.done).toBe(true);
 const ids=v.runs[0]!.output.map(t=>t.id);
 const matches=v.runs[1]!.parts[0]!.matches.slice(0,4);
 for(const match of matches){
  const [x,y]=match.entryIds.map(id=>ids.indexOf(id!)) as [number,number];
  expect(x%4).not.toBe(y%4);expect(x<4).not.toBe(y<4);
  expect([x,y].sort()).not.toEqual([0,5]);
 }
});
