import {it,expect} from 'vitest';
import {createLeague,newSeason,standings,type Item,type Fact,type Book} from './league';
import {addItem,groupSelected,periodsOf,removeItem,withPeriods} from './periods';
import {validate,bundle,parseBundle,mergeBook} from './data';
import {emptyWorkspace} from '../infrastructure/storage';
import {emptyMultiStageWorkspace} from '../infrastructure/multiStageStorage';

const date='2026-12-15';
function item(id:string):Item{return {id,half:4,level:'B',date,manual:false}}
function fact(id:string,a:string,b:string):Fact{
  return {name:id,id,family:'legacy',started:true,locked:false,date,done:true,champ:a,
    teams:[a,b].map(id=>({id,name:id,entry:id,form:0,r:1500})),
    results:[{a,b,y:1,origin:'手动',bo:1,stage:'main',match:'1',offset:[0,0]}]};
}
function fixture(){
  const league=createLeague('示例');
  const events=[fact('first','a','b'),fact('east','a','c'),fact('west','d','e'),fact('next','a','b')];
  const facts=new Map(events.map(f=>[f.id,f]));
  const s=league.seasons[0]!;
  s.items=events.map(f=>item(f.id));
  const parts=groupSelected(periodsOf(s),new Set(['east','west']),'',4,'春季赛');
  const season=withPeriods(s,parts);
  return {league,season,parts,facts,events,s};
}
it('keeps legacy scores and snapshots until opt-in',()=>{
  const {league,s,facts}=fixture();
  const old=standings(league,facts);
  expect(old.table.get('a')!.history.length).toBe(4);
  expect(old.table.get('a')!.history[0]!.after).toBe(1512);
  league.seasons=[withPeriods(s,periodsOf(s))];
  expect(standings(league,facts).ranking).toEqual(old.ranking);
  expect(standings(league,facts).bases).toEqual(old.bases);
});
it('one common baseline, one decay even when absent, next period sees the joint result',()=>{
  const {league,season,facts}=fixture();league.seasons=[season];
  const scores=standings(league,facts);
  expect(scores.bases.get('east')!.get('a')).toBe(1512);
  expect(scores.table.get('a')!.history.length).toBe(3);
  expect(scores.table.get('b')!.history[1]!.after).toBeCloseTo(1500-12*2**(-1/4),11);
  expect(scores.bases.get('next')!.get('a')).toBe(scores.table.get('a')!.history[1]!.after);
  expect(scores.table.get('d')!.history[0]!.after).toBe(1512);
  expect(scores.table.get('c')!.history[0]!.decay).toBeCloseTo(0);
});
it.each(['off','season','event'] as const)('identical ratings even with shared teams and uneven weights in %s mode',mode=>{
  const {league,parts,facts,s}=fixture();
  facts.set('west',fact('west','d','a'));
  parts[1]!.items[1]!.level='S+';
  function run(){
    league.seasons=[withPeriods({...s,mode,closed:true},parts),newSeason(2)];
    return standings(league,facts);
  }
  const a=run();
  parts[1]!.items.reverse();
  const b=run();
  expect(a.ranking).toEqual(b.ranking);expect(a.bases).toEqual(b.bases);
  expect(a.bases.get('west')!.get('a')).toBe(a.bases.get('east')!.get('a'));
  const record=a.table.get('a')!.history[1]!;
  expect(record.count).toBe(2);
  expect(record.delta).toBeCloseTo(24*(1-3/(1+10**((1500-record.before)/400))),10);
  if(mode==='event')expect(record.adjustments?.length).toBe(2);
  if(mode==='season')expect(a.table.get('a')!.history.at(-1)!.weight).toBeCloseTo(.6*2+.4*1.25);
});
it('unresolved events hold the whole period and later snapshots, except unscored events',()=>{
  const {league,season,facts}=fixture();league.seasons=[season];
  facts.get('west')!.done=false;
  const pending=standings(league,facts);
  expect(pending.table.get('a')!.r).toBe(1512);
  expect(pending.pending.has('west')).toBe(true);
  expect(pending.bases.has('next')).toBe(false);
  expect(pending.bases.has('east')).toBe(true);
  facts.delete('west');expect(standings(league,facts).bases.has('next')).toBe(false);
  season.items[2]!.level='不计分';
  expect(standings(league,facts).bases.has('next')).toBe(true);
});
it('skips empty and fully filtered periods, honors the period half life',()=>{
  const {league,parts,facts,s}=fixture();
  parts[1]!.half=8;
  parts.push({id:'empty',name:'空期',items:[],half:3});
  league.seasons=[withPeriods(s,parts)];
  expect(standings(league,facts).bases.get('next')!.get('b')).toBeCloseTo(1500-12*2**(-1/8),10);
  parts[1]!.items.forEach(it=>{it.manual=true;facts.get(it.id)!.results[0]!.origin='混合'});
  league.seasons=[withPeriods(s,parts)];
  expect(standings(league,facts).table.get('a')!.history.length).toBe(2);
});
it('reassigns, splits and removes entries without losing unrelated events',()=>{
  const {season,parts}=fixture();
  const expanded=addItem(season,item('new'),parts[1]!.id);
  expect(periodsOf(expanded)[1]!.items.map(i=>i.id)).toEqual(['east','west','new']);
  const moved=groupSelected(periodsOf(expanded),new Set(['east','next']),parts[0]!.id,4,'');
  expect(moved.map(p=>p.items.length)).toEqual([3,2]);
  const split=groupSelected(moved,new Set(['east']),'',5,'独立');
  expect(split.map(p=>p.items.length)).toEqual([1,2,2]);
  expect(removeItem(withPeriods(season,split),'new').items.map(i=>i.id)).toEqual(['east','first','next','west']);
});
it('versioned archive roundtrip preserves manual boundaries and rejects inconsistent sizes',()=>{
  const {league,season,events,facts}=fixture();
  const old:Book={version:1,archive:events,leagues:[structuredClone(league)]};
  const w=emptyWorkspace(),m=emptyMultiStageWorkspace();
  expect(parseBundle(bundle(w,m,old)).book).toEqual(old);
  league.seasons=[season];league.lineage.push('apply');
  const b:Book={version:2,archive:events,leagues:[league]};
  const restored=parseBundle(bundle(w,m,b)).book;
  expect(mergeBook(old,restored).book).toEqual(b);
  expect(standings(restored.leagues[0]!,new Map(restored.archive.map(f=>[f.id,f]))).ranking).toEqual(standings(league,facts).ranking);
  expect(()=>validate({...b,version:1})).toThrow();
  season.periods![0]!.size=2;expect(()=>validate(b)).toThrow();
  season.periods![0]!.size=1;season.periods![0]!.half=5;expect(()=>validate(b)).toThrow();
});
