import {defaultSeriesConfig} from '../core/scorekeeping/config';
import {it,expect} from 'vitest';
import {finishSwiss,legacyFixture,at,swissFixture,act} from '../test/phase4Fixtures';
import {configureSimulation} from '../application/strengthSettings';
import {undoLastSimulatedGame,prepareSimulation,simulateNextGame} from '../application/simulation';
import {emptyMultiStageWorkspace,validateMultiStageWorkspace} from '../infrastructure/multiStageStorage';
import {composedFixture} from '../composed/testFixtures';
import {prepareWholeEvent} from '../composed/engine';
import {insertComposed} from '../composed/storage';
import {applyMulti,ratingConfig,factsFor} from './facts';
import {createLeague,standings,amplitude,newSeason,type Fact,type Book} from './league';
import {expected,forms,evolve} from './form';
import {bundle,parseBundle,mergeBook,validate} from './data';
import {splitRecords,expandRecords} from '../infrastructure/partitions';
import {singleElimination,hybridDouble,finalDrawSeed} from '../templates/large-knockout';
import {createRegisteredTournament} from '../application/actions';
import {emptyWorkspace,decodeWorkspace} from '../infrastructure/storage';

const item=(id:string)=>({id,date:at,half:4,level:'B' as const,manual:false});
function setup(){
  const l=createLeague('联赛'),s=l.seasons[0]!,w=legacyFixture(),m=emptyMultiStageWorkspace();
  const f=[...factsFor(w,m).values()][0]!;
  s.items.push(item(f.id));const c=ratingConfig(l,f,standings(l,new Map([[f.id,f]])).bases.get(f.id)!);
  w.tournaments[0]=configureSimulation(w.tournaments[0]!,c,at);
  return {l,s,w,m};
}
it('half life, amplitude and limits',()=>{
  const {l}=setup();
  expect(l.half).toBe(4);
  expect([amplitude(1700,1.5),amplitude(1500,1.5),amplitude(1700,1),amplitude(1500,1)]).toEqual([20,30,10,20]);
  expect([amplitude(0,2),amplitude(3000,.4),amplitude(1500,0)]).toEqual([45,8,0]);
  const p=expected(1350,1560,1);expect(expected(1350,1560,3)).toBeCloseTo(3*p*p-2*p**3,10);
  for(const h of [2,9,3.5])expect(()=>validate({version:1,archive:[],leagues:[{...l,half:h}]})).toThrow();
  expect(evolve(60,1,.2,.3,true,18)).toBe(60);
  expect(evolve(60,1,.2,.3,false,0)).toBe(25);
});
it('freezes BO, recovers history, deterministic season adjustment, manual-only and absence',()=>{
  const {l,s,w,m}=setup(),t=w.tournaments[0]!;
  const game=simulateNextGame(t,t.matches[0]!.id,()=>.1,at);
  if(game.matches[0]!.status!=='completed')expect(forms(game)).toEqual(forms(t));
  w.tournaments[0]=prepareSimulation(t,'all',false,()=>.1,at).next;
  const facts=factsFor(w,m),f=[...facts.values()][0]!;
  expect(f.done).toBe(true);expect(f.results.length).toBe(7);
  expect(f.results.every(g=>g.origin==='模拟')).toBe(true);
  const first=standings(l,facts).ranking[0]!;
  s.items[0]!.manual=true;expect(standings(l,facts).ranking).toHaveLength(0);s.items[0]!.manual=false;
  const inactive=f.results.filter(r=>r.a!==first.id&&r.b!==first.id);
  for(let n=0;n<4;n++){const id='absent'+n;facts.set(id,{...f,id,results:inactive});s.items.push(item(id))}
  const after=standings(l,facts).table.get(first.id)!;
  expect(after.r).toBeCloseTo(1500+(first.r-1500)/2);
  s.closed=true;l.seasons.push(newSeason(2));
  const book:Book={version:1,leagues:[l],archive:[]};
  const restored=parseBundle(bundle(w,m,book));
  expect(standings(restored.book.leagues[0]!,facts).ranking).toEqual(standings(l,facts).ranking);
  expect(standings(l,facts).ranking[0]!.history.at(-1)!.limit).toBeGreaterThan(0);
  expect(mergeBook(book,{...book,leagues:[{...l,name:'fork'}]}).kept).toHaveLength(1);
  expect(factsFor(restored.data.legacy!,m).get(f.id)).toEqual(f);
});
it('swiss snapshot persists after simulated match',()=>{
  const {l,w,m}=setup();m.events=[swissFixture()];m.version=6;
  const f=factsFor(w,m).get('phase4')!;
  const multi=applyMulti(m,f,ratingConfig(l,f,new Map(f.teams.map(t=>[t.id,1500]))),at);
  multi.events[0]=act(multi.events[0]!,{type:'simulation',roundNumber:1,matchId:'R1M1',mode:'match',seed:52,at});
  const fact=factsFor(w,validateMultiStageWorkspace(multi)).get(f.id)!;
  expect(fact.results.length).toBe(1);expect(fact.seed).toBeTruthy();
});
it('composed groups and playoffs count as one event',()=>{
  const {w,e}=composedFixture(),m=insertComposed(emptyMultiStageWorkspace(),e);
  const f=factsFor(w,m).get(e.id)!,config=ratingConfig(createLeague('组合'),f,new Map(f.teams.map(t=>[t.id,1500])));
  const multi=applyMulti(m,f,config,at);
  const next=prepareWholeEvent(multi.composedEvents!.find(item=>item.kind==='composed-event')!,42,at).next;
  multi.composedEvents=[next];
  const result=factsFor(w,validateMultiStageWorkspace(multi)).get(e.id)!;
  expect(result.done).toBe(true);expect(result.results.length).toBeGreaterThanOrEqual(31);
  expect(result.results.every(g=>g.offset.every(x=>Math.abs(x)<=60))).toBe(true);
},30000);
it('32-team mixed formats, partition round trip and 1000 scoring events',()=>{
  const w=emptyWorkspace(),m=emptyMultiStageWorkspace(),l=createLeague('压力测试'),s=l.seasons[0]!;
  w.participants=Array.from({length:32},(_,i)=>({id:'p'+i,name:'队伍'+i,attributes:{},extensions:{}}));
  const facts=new Map<string,Fact>();
  for(let i=1;i<=100;i++){
    const id='cup'+i;
    const t=createRegisteredTournament(w,id,id,at,{...defaultSeriesConfig,defaultBestOf:1},i%2?singleElimination(32):hybridDouble(32,finalDrawSeed(i)),'winner',{participantIds:w.participants.map(p=>p.id),drawSeed:i}).tournaments.at(-1)!;
    const done=prepareSimulation(t,'all',false,()=>i%3?.1:.9,at).next;
    const f=factsFor({...w,tournaments:[done]},m).get(id)!;
    expect(f.done).toBe(true);facts.set(id,f);s.items.push(item(id));
    w.tournaments.push(done);
  }
  const data=JSON.stringify(w),parts=splitRecords('demo',data);
  console.log('100 event bytes',new Blob([data]).size);
  expect(parts.size).toBe(101);
  const decoded=expandRecords('demo',parts.get('demo')!,parts);
  expect(decoded===data).toBe(true);
  expect(decodeWorkspace(decoded).tournaments.length).toBe(100);
  for(let i=101;i<=1000;i++){
    const id='cup'+i;
    facts.set(id,{...facts.get('cup'+(1+i%100))!,id});s.items.push(item(id));
  }
  const ranking=standings(l,facts).ranking;
  expect(ranking).toHaveLength(32);expect(ranking[0]!.history.length).toBe(1000);
  expect(ranking.every(r=>Number.isFinite(r.r)&&r.r>=0&&r.r<=3000)).toBe(true);
},120000);
it('BO3 uses one frozen matchup and undo restores the state',()=>{
  const t=setup().w.tournaments[0]!;
  t.seriesConfig!.defaultBestOf=3;
  const id=t.matches[0]!.id;
  const step=simulateNextGame(t,id,()=>.02,at);
  expect(forms(step)).toEqual(forms(t));
  const done=simulateNextGame(step,id,()=>.02,at);
  const batch=prepareSimulation(t,id,false,()=>.02,at).next;
  const odds=done.simulation!.history.flatMap(h=>h.draws!.map(d=>d.probability));
  expect(odds[0]).toBe(odds[1]);
  expect(forms(done)).toEqual(forms(batch));
  expect(forms(undoLastSimulatedGame(done,id,at))).toEqual(forms(step));
});
it('carries across Swiss rounds and keeps scores stable after import',()=>{
  const {l,w,m}=setup();m.events=[swissFixture()];m.version=6;
  const f=factsFor(w,m).get('phase4')!;
  const multi=applyMulti(m,f,ratingConfig(l,f,new Map(f.teams.map(t=>[t.id,1500]))),at);
  multi.events[0]=finishSwiss(multi.events[0]!);
  const first=factsFor(w,multi).get(f.id)!;
  expect(first.results.length).toBeGreaterThan(24);
  const b=parseBundle(bundle(w,multi,{version:1,leagues:[l],archive:[]}));
  expect(factsFor(w,b.data.multiStage!).get(f.id)).toEqual(first);
},30000);
