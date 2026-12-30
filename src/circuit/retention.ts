import type {Stores} from './CircuitPage';
import {currentRaw,decodeBook,writeBook} from './data';
import {factsFor} from './facts';
import type {Book,Fact} from './league';
import {coreReader,RETENTION_KEY} from '../infrastructure/coreDatabase';
import {guardedSet,withBrowserWrite,WORKSPACE_KEY,MULTISTAGE_KEY} from '../infrastructure/storageGate';
import {archiveMulti} from '../infrastructure/multiStageStorage';
import {persistWorkspace} from '../infrastructure/storage';
import {vault} from '../infrastructure/vault';

export type Level=NonNullable<Fact['retention']>;
export const levels={standard:'标准 · 逐局结果',compact:'精简 · 大场比分',result:'仅结果 · 保留评分依据'};
export type Policy={enabled:boolean;full:number;standard:number;after:'compact'|'result'};
export const initial:Policy={enabled:false,full:20,standard:100,after:'compact'};
export function readPolicy():Policy{
 try{
   const p=JSON.parse(coreReader.getItem(RETENTION_KEY)??'null');
   if(typeof p?.enabled==='boolean'&&Number.isSafeInteger(p.full)&&Number.isSafeInteger(p.standard)&&p.full>=0&&p.standard>=p.full&&['compact','result'].includes(p.after))return p;
 }catch{/* An invalid preference must never enable archive writes. */}
 return initial;
}
export async function setPolicy(policy:Policy){
 if(!Number.isSafeInteger(policy.full)||!Number.isSafeInteger(policy.standard)||policy.full<0||policy.standard<policy.full)throw Error('请设置递增的非负整数范围');
 await withBrowserWrite(port=>guardedSet(port,RETENTION_KEY,JSON.stringify(policy)));
}
export function reduceFact(f:Fact,level:Level):Fact{
 return {...f,retention:level,results:f.results.map(m=>{
   const next={...m};
   if(level!=='standard')delete next.games;
   if(level==='result')delete next.score;
   return next;
 })};
}
export function guard({store,multi}:Stores,book:Book){
 const skip=new Set(book.leagues.flatMap(l=>l.seasons.flatMap(s=>s.items.filter(i=>i.star).map(i=>i.id))));
 for(const s of book.systems??[])for(const n of s.nodes)if(n.event)skip.add(n.event);
 for(const g of multi.state.groupStages??[])skip.add(g.parentEventId);
 return (f:Fact)=>f.done&&!f.locked&&!skip.has(f.id)&&!store.unsaved&&!multi.unsaved&&!store.blocked&&!multi.blocked&&!store.needsMigration&&!multi.needsMigration;
}
export function automatic(input:Stores,p:Policy,book:Book){
 const ok=guard(input,book);
 const {store,multi}=input,active=new Set([store.state.activeTournamentId,multi.state.activeEventId,multi.state.activeComposedId]);
 const items=[...factsFor(store.state,multi.state,book.archive).values()].filter(f=>f.done).sort((a,b)=>Date.parse(b.date)-Date.parse(a.date));
 const map=new Map<string,Level>();
 const saved=new Map(book.archive.map(a=>[a.id,a]));
 items.forEach((f,i)=>{
  if(i<p.full||!ok(f)||active.has(f.id))return;
  const prev=saved.get(f.id);
  const level=i<p.standard?'standard':p.after;
  if(!prev||prev.retention==='standard'&&level!=='standard'||prev.retention==='compact'&&level==='result')map.set(f.id,level);
 });
 return map;
}
export async function archiveBatch(input:Stores,levels:Map<string,Level>,raw:string|null){
 const {store,multi}=input,w=store.state,m=multi.state,left=store.rawSnapshot(),right=multi.rawSnapshot();
 const book=decodeBook(raw),ok=guard(input,book),facts=factsFor(w,m,book.archive);
 const drop=[...levels].map(([id,level])=>{
   const f=facts.get(id);
   if(!f||!ok(f))throw Error('存在进行中、锁定、收藏或有关联的赛事，已停止归档');
   return reduceFact(f,level);
 });
 if(!drop.length)throw Error('未选择可归档赛事');
 const ids=new Set(levels.keys());
 const nextBook={...book,archive:[...book.archive.filter(f=>!ids.has(f.id)),...drop]};
 const nextW={...w,tournaments:w.tournaments.filter(t=>!ids.has(t.id)),revision:w.revision+1,activeTournamentId:ids.has(w.activeTournamentId??'')?null:w.activeTournamentId};
 if(currentRaw()!==raw)throw Error('系列赛已变化');
 await withBrowserWrite(async port=>{
  if(port.getItem(WORKSPACE_KEY)!==left||port.getItem(MULTISTAGE_KEY)!==right||port.getItem(RETENTION_KEY)!==coreReader.getItem(RETENTION_KEY))throw Error('归档前数据已变化');
  const rev=Number(coreReader.getItem('revision'));
  await vault().backup(rev,'归档前 · '+drop.length+' 届');
  if(nextW.tournaments.length!==w.tournaments.length)persistWorkspace(port,left,nextW);
  if([...m.events,...m.composedEvents??[]].some(t=>ids.has(t.id)))archiveMulti(port,right,m,ids);
  writeBook(port,raw,nextBook);
 });
 store.reload();multi.reload();
}
