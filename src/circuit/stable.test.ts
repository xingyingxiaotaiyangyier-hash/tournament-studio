import {expect,it} from 'vitest';
import {stableLeague,stableSeason,standings,createLeague,type Fact,type Level,type League} from './league';
import {stableStep,stableConfig,forms,checkForm} from './form';
import {newYear} from './g2';
import {validate,decodeBook,bundle,parseBundle} from './data';
import {factsFor,ratingConfig} from './facts';
import {legacyFixture,at} from '../test/phase4Fixtures';
import {emptyMultiStageWorkspace} from '../infrastructure/multiStageStorage';
import {configureSimulation} from '../application/strengthSettings';
import {prepareSimulation} from '../application/simulation';
import {register} from '../flow/register';
import {spec} from '../flow/plan';
import {matchupProbability} from '../core/strength';
import {appendFlow,flowSummary} from '../flow/engine';
import {emptyWorkspace} from '../infrastructure/storage';

function fixture(l:League=stableLeague('稳')){
 const s=l.seasons.at(-1)!,facts=new Map<string,Fact>();
 l.initial={a:1700,b:1300};
 function add(id:string,y:number,count=1,level:Level='S',a='a',b='b'){
  s.items.push({id,half:l.half,level,manual:false,date:at});
  facts.set(id,{id,name:id,date:at,family:'legacy',started:true,done:true,locked:false,
   teams:[a,b].map(id=>({id,entry:id,name:id,r:1500,form:0})),
   results:Array.from({length:count},(_,i)=>({a,b,y,origin:'模拟',bo:5,match:String(i),stage:'main',offset:[0,0]}))});
 }
 return {l,s,facts,add,score:()=>standings(l,facts)};
}
it('protects an isolated upset without forcing the next outcome or punishing absences',()=>{
 const x=fixture(),old=fixture(createLeague('147'));
 x.add('spring',0);old.add('spring',0);
 expect(old.score().rating('a')).toBeCloseTo(1632.414,3);
 const r=x.score().rating('a');
 expect(r).toBeCloseTo(1685.098,3);
 x.add('other',1,1,'S','c','d');
 expect(x.score().rating('a')).toBe(r);
 x.add('summer',1,1,'S','a','c');
 expect(x.score().bases.get('summer')!.get('a')).toBe(r);
 expect(x.score().rating('a')).toBeGreaterThan(r);
});
it('never lowers a team after a clean sweep and updates on sustained poor form',()=>{
 const x=fixture();
 for(let i=0;i<15;i++){
  const before=x.score().rating('a');
  x.add(String(i),1);
  expect(x.score().rating('a')).toBeGreaterThanOrEqual(before);
 }
 const before=x.score().rating('a');
 for(let i=15;i<20;i++)x.add(String(i),0,5);
 expect(x.score().rating('a')).toBeLessThan(before-80);
});
it('caps every level symmetrically and uses the same opening in simultaneous events',()=>{
 for(const [level,cap] of Object.entries({'S+':30,S:25,A:20,B:15,C:10,D:5})){
  const x=fixture();x.add('one',0,40,level as Level);
  expect(x.score().rating('a')).toBe(1700-cap);
  expect(x.score().rating('b')).toBe(1300+cap);
 }
 const x=fixture();x.add('one',0,5);x.add('two',0,5);
 x.s.periods=[{id:'same',name:'same',size:2,half:16}];x.s.ordered=true;
 expect(x.score().rating('a')).toBe(1670);
 expect(x.score().bases.get('two')!.get('a')).toBe(1700);
 x.s.items.reverse();expect(x.score().rating('a')).toBe(1670);
});
it('migrates G2+ B once, retaining results and excluding all boosts, even for idle teams',()=>{
 const x=fixture(createLeague('old'));x.add('legacy',0);
 x.s.g2=newYear(x.l.id+'/'+x.s.id,{a:1640,b:1390,c:1601});
 for(const t of Object.values(x.s.g2.teams))t.P=0;
 x.s.g2.teams.a!.P=120;
 const original=JSON.stringify(x.facts.get('legacy'));
 x.s.closed=true;x.l.seasons.push(stableSeason(x.l));x.l.half=16;
 const book=decodeBook(JSON.stringify({version:2,archive:[],leagues:[x.l]}));
 const score=standings(book.leagues[0]!,x.facts);
 expect(score.rating('a')).toBe(1640);expect(score.rating('c')).toBe(1601);
 expect(score.table.get('a')!.count).toBe(1);
 expect(JSON.stringify(x.facts.get('legacy'))).toBe(original);
});
it('replays 15 seasons without idle erosion, seasonal redraws or large jumps',()=>{
 const x=fixture();x.l.id='seed';
 for(let year=0;year<15;year++){
  const season=x.l.seasons.at(-1)!;season.id='s'+year;
  const prev=x.score().rating('a');
  const event=fixtureForSeason(x.l,x.facts,year);
  expect(event.bases.get('e'+year)!.get('a')).toBe(prev);
  const before=event.rating('a');
  season.closed=true;x.l.seasons.push(stableSeason(x.l));
  const after=x.score().rating('a');
  expect(Math.abs(after-before)).toBeLessThanOrEqual(12);
  expect(x.score().rating('a')).toBe(after);
 }
 for(const half of [4,16,32])validate({version:2,archive:[],leagues:[{...x.l,half}]});
 for(const half of [3,16.5,33])expect(()=>validate({version:2,archive:[],leagues:[{...x.l,half}]})).toThrow();
});
function fixtureForSeason(l:League,facts:Map<string,Fact>,i:number){
 const id='e'+i,t=fixture();t.add(id,i%4===0?0:1);
 l.seasons.at(-1)!.items.push(t.s.items[0]!);
 facts.set(id,t.facts.get(id)!);return standings(l,facts);
}
it('exhaustively checks stable-v1 integer noise, carries and extreme odds',()=>{
 let max=0,step=0;
 for(let f=-30;f<=30;f++)for(let noise=-6;noise<=6;noise++)for(const y of [0,.5,1])for(const p of [0,.01,.5,.99,1]){
  const n=stableStep(f,y,p,noise);
  max=Math.max(max,Math.abs(n));step=Math.max(step,Math.abs(n-f));
 }
 expect([max,step]).toEqual([30,8]);
 expect(()=>checkForm({model:'stable-v1',active:true,carry:{a:31},seed:'x'})).toThrow();
});
it('uses the same snapshot after reload, stable form and the old 400-scale curve',()=>{
 const w=legacyFixture(),m=emptyMultiStageWorkspace(),l=stableLeague('series');
 const t=w.tournaments[0]!,f=factsFor(w,m).get(t.id)!;
 l.seasons[0]!.items.push({id:t.id,level:'A',manual:false,date:at,half:16});
 const cfg=ratingConfig(l,f,new Map(f.teams.map(v=>[v.id,1500])));
 expect(cfg.form?.model).toBe('stable-v1');
 const start=configureSimulation(t,cfg,at);
 expect(Object.values(forms(start)).every(v=>Math.abs(v)<=20)).toBe(true);
 w.tournaments[0]=prepareSimulation(start,'all',false,()=>.37,at).next;
 const pair=start.matches[0]!.entryIds as [string,string];
 expect(matchupProbability(start,pair).algorithm).toBe('elo-400-v1');
 const saved=parseBundle(bundle(w,m,{version:2,archive:[],leagues:[l]}));
 expect(saved.book.leagues[0]).toEqual(l);
 const result=factsFor(w,m).get(t.id)!;
 expect(result.done).toBe(true);
 expect(result.results.every(r=>r.offset.every(v=>Math.abs(v)<=30))).toBe(true);
 expect(stableConfig(t.entries,{},cfg.form!.seed)).toEqual(cfg);
});
it('standalone group into knockout retains form across the phase boundary',()=>{
 const w=emptyWorkspace(),ids=Array.from({length:16},(_,i)=>'p'+i);
 w.participants=ids.map(id=>({id,name:id,attributes:{},extensions:{}}));
 const made=register(w,ids,'cup',{size:16,stages:[spec('group',4,2),spec('double')]},37,{version:1,mode:'strength',ratings:{}},'');
 if(made.kind!=='composed'||made.event.kind!=='flow-event')throw Error('flow expected');
 const e=made.event;expect(e.config.form?.model).toBe('stable-v1');
 const played=appendFlow(e,{type:'play',mode:'all',at:e.createdAt,seed:102});
 const v=flowSummary(played);
 expect(v.done).toBe(true);
 const next=v.runs[1]!.parts[0]!,last:Record<string,number>={};
 // Include any tie-break matches before the handoff, checking their inputs too.
 for(const part of v.runs[0]!.parts){
  for(const p of part.entries)if(last[p.id]!==undefined)expect(part.simulationConfig!.form!.carry![p.id]).toBe(last[p.id]);
  Object.assign(last,forms(part));
 }
 for(const p of next.entries)expect(next.simulationConfig!.form!.carry![p.id]).toBe(last[p.id]);
 expect(flowSummary(JSON.parse(JSON.stringify(played))).winner).toEqual(v.winner);
});
