import {it,expect} from 'vitest';
import {newYear,G2,g2Config,g2Odds,effective,matchSnapshot,checkYear,advanceG2} from './g2';
import {emptyWorkspace} from '../infrastructure/storage';
import {emptyMultiStageWorkspace,validateMultiStageWorkspace} from '../infrastructure/multiStageStorage';
import {insertComposed} from '../composed/storage';
import {register} from '../flow/register';
import {startingPlan,shortcuts} from '../flow/QuickBuild';
import {appendFlow,flowSummary} from '../flow/engine';
import {prepareSimulation} from '../application/simulation';
import {matchupProbability,validateDraw,validateSimulationConfig} from '../core/strength';
import {bundle,parseBundle,validate} from './data';
import {applyMulti,factsFor,ratingConfig} from './facts';
import {createLeague,standings} from './league';
import {finishSwiss,swissFixture,at,legacyFixture} from '../test/phase4Fixtures';
import {composedFixture} from '../composed/testFixtures';
import {prepareWholeEvent} from '../composed/engine';
import {replaySwissEvent} from '../application/swissActions';
import {reduceFact} from './retention';

const ids=Array.from({length:64},(_,i)=>'team'+i);
const initial=Object.fromEntries(ids.map((id,i)=>[id,1700-400*i/63]));
function make(){
 const w=emptyWorkspace();
 w.participants=ids.map(id=>({id,name:id,extensions:{},attributes:{}}));
 const l=createLeague('series'),s=l.seasons[0]!;
 s.g2=newYear(l.id+'/'+s.id,initial);
 return {w,l,y:s.g2};
}
const config={version:1 as const,mode:'strength' as const,ratings:initial};
it('annual distribution, eligibility, reproducibility and fast opening',()=>{
 let years=0,n=0;
 for(let i=0;i<1200;i++){
  const y=newYear('year'+i,initial);
  const peak=ids.filter(t=>y.teams[t]!.P);
  expect(peak.length).toBeLessThanOrEqual(1);
  if(peak.length){expect(ids.indexOf(peak[0]!)).toBeLessThan(16);years++}
  n+=ids.filter(t=>y.teams[t]!.X).length;
 }
 expect(Math.abs(years/1200-.79)).toBeLessThan(.04);
 expect(Math.abs(n/(1200*64)-.04)).toBeLessThan(.004);
 const y=newYear('year',initial);
 expect(newYear('year',Object.fromEntries(Object.entries(initial).reverse()))).toEqual(y);
 const a=newYear('a',initial,y),b=newYear('b',initial,a);
 expect(a.variance).toBeCloseTo(.25*y.variance+37.1**2);
 expect(Math.sqrt(a.variance)).toBeGreaterThan(55);expect(Math.sqrt(b.variance)).toBeLessThan(55);
 expect(newYear('c',initial,b).variance).toBeCloseTo(b.variance*G2.retention**2+G2.innovation**2);
 expect(()=>checkYear({...y,version:'bad' as never})).toThrow();
});
it('B A P X are shared and R cannot feed back into new events',()=>{
 const {y}=make(),entries=ids.map(id=>({id,participantId:id}));
 const a=g2Config(entries,'spring',y),b=g2Config(entries.slice(0,8),'summer',y);
 expect(g2Config(entries,'spring',JSON.parse(JSON.stringify(y)))).toEqual(a);
 const t=ids[0]!;
 expect(a.form!.g2!.rows[t]).toMatchObject(y.teams[t]!);
 expect(b.form!.g2!.rows[t]).toMatchObject(y.teams[t]!);
 expect(a.form!.g2!.rows[t]!.F).not.toBe(b.form!.g2!.rows[t]!.F);
 expect(g2Odds(1500,1500)).toBe(.5);expect(g2Odds(1600,1500)).toBeCloseTo(1/(1+10**(-100/360)),12);
 a.ratings[t]=1;expect(()=>validateSimulationConfig(a,ids)).toThrow();
});
it('direct invites, group, Swiss rounds, double bracket, replay and archived facts',()=>{
 const {w,l,y}=make(),p=structuredClone(startingPlan);
 const made=register(w,ids.slice(0,p.size),'spring',p,72,config,'',y);
 if(made.kind!=='composed'||made.event.kind!=='flow-event')throw Error('flow');
 let e=made.event;
 for(let i=1;i<=12&&!flowSummary(e).done;i++){
   const last=flowSummary(e).runs.at(-1)!.stage;
   e=appendFlow(e,{type:'play',seed:i,at:e.createdAt,mode:last.kind==='swiss'&&last.pending?'rematch':'all'});
 }
 const v=flowSummary(e);expect(v.done).toBe(true);
 const [group,swiss,final]=v.runs;
 const next=advanceG2(e.config,group!.output.map(p=>p.id));
 for(const t of swiss!.parts){
  for(const a of t.entries)expect(t.simulationConfig!.form!.g2!.rows[a.id]).toEqual(next.form!.g2!.rows[a.id]);
 }
 for(const a of swiss!.entries){
   const same=next.form!.g2!.rows[a.id]!.F===e.config.form!.g2!.rows[a.id]!.F;
   expect(same).toBe(ids.indexOf(a.id)>=16);
 }
 expect(final!.parts[0]!.simulationConfig!.form!.g2!.stage).toBe(2);
 const m=insertComposed(emptyMultiStageWorkspace(),e),f=factsFor(w,m).get(e.id)!;
 expect(f.done).toBe(true);
 l.seasons[0]!.items.push({id:e.id,date:e.createdAt,level:'S+',half:4,manual:false});
 const before=JSON.stringify(y);
 expect(standings(l,new Map([[e.id,f]])).ranking.length).toBe(p.size);
 expect(JSON.stringify(y)).toBe(before);
 const copy=parseBundle(bundle(w,m,{version:2,leagues:[l],archive:[]}));
 expect(copy.book.leagues[0]!.seasons[0]!.g2).toEqual(y);
 expect(factsFor(w,copy.data.multiStage!).get(e.id)).toEqual(f);
 expect(validate({version:2,leagues:[l],archive:[reduceFact(f,'result')]}).archive[0]!.g2).toEqual(f.g2);
},30000);
it.each([4,5,7,9])('classic bracket %i records and validates every game',i=>{
 const {w,y}=make(),p=shortcuts[i]![5];
 const r=register(w,ids.slice(0,p.size),'cup',p,37,config,'',y);
 if(r.kind!=='legacy')throw Error('legacy');
 const state=r.create(w),t=state.tournaments[0]!;
 const done=prepareSimulation(t,'all',false,()=>.61).next,draws=done.simulation!.history.at(-1)!.draws!;
 expect(draws.length).toBeGreaterThan(t.matches.length);
 for(const draw of draws){
   validateDraw(draw,done);expect(draw.algorithm).toBe('g2plus-360-v1');
   const frame=matchSnapshot(done,draw.matchId)!;
   expect(draw.ratings).toEqual(draw.entryIds.map(id=>effective(frame.rows[id]!)));
   expect(draw.probability).toBe(g2Odds(draw.ratings[0],draw.ratings[1]));
 }
 expect(()=>validateDraw({...draws[0]!,probability:0},done)).toThrow();
 expect(matchSnapshot(done,done.matches.at(-1)!.id)!.stage).toBe(i>=7?1:0);
 state.tournaments=[done];
 expect(()=>parseBundle(bundle(state,emptyMultiStageWorkspace(),{version:1,leagues:[],archive:[]}))).not.toThrow();
});
it('legacy Swiss reconfiguration carries F across all five rounds and ignores ranking changes',()=>{
 const w=legacyFixture(),m=emptyMultiStageWorkspace();m.version=6;m.events=[swissFixture()];
 const f=factsFor(w,m).get('phase4')!,l=createLeague('Swiss'),s=l.seasons[0]!;
 s.items=[{id:f.id,date:f.date,half:4,level:'A',manual:false}];
 s.g2=newYear(l.id+'/'+s.id,Object.fromEntries(f.teams.map(t=>[t.id,1650])));
 const cfg=ratingConfig(l,f,new Map());
 expect(ratingConfig(l,f,new Map(f.teams.map(t=>[t.id,1000])))).toEqual(cfg);
 const multi=applyMulti(m,f,cfg,at);multi.events[0]=finishSwiss(multi.events[0]!);
 const v=replaySwissEvent(multi.events[0]);
 for(const t of Object.values(v.roundTournaments!))expect(t.simulationConfig!.form!.g2).toEqual(cfg.form!.g2);
 expect(factsFor(w,validateMultiStageWorkspace(multi)).get(f.id)!.results.length).toBe(33);
});
it('legacy composed playoffs update form once',()=>{
 const {w,e}=composedFixture(),m=insertComposed(emptyMultiStageWorkspace(),e);
 const f=factsFor(w,m).get(e.id)!;
 const cfg=g2Config(f.teams.map(t=>({id:t.entry,participantId:t.id})),e.id,newYear('test',{}));
 const a=applyMulti(m,f,cfg,at);
 const next=prepareWholeEvent(a.composedEvents!.find(t=>t.kind==='composed-event')!,42,at).next;
 a.composedEvents=[next];const end=factsFor(w,validateMultiStageWorkspace(a)).get(e.id)!;
 expect(end.done).toBe(true);expect(end.g2!.rows[end.teams.find(t=>t.id===end.champ)!.entry]!.F).not.toBe(cfg.form!.g2!.rows[end.teams.find(t=>t.id===end.champ)!.entry]!.F);
});
it('legacy strength configuration retains 400 curve',()=>{
 const t=legacyFixture().tournaments[0]!,pair=t.matches[0]!.entryIds as [string,string];
 t.simulationConfig={...config,ratings:Object.fromEntries(t.entries.map(e=>[e.id,e.id===pair[0]?1900:1500]))};
 expect(matchupProbability(t,pair).probability).toBeCloseTo(10/11);
});
