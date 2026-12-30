import type {Workspace} from '../domain/models';
import type {MultiStageWorkspace} from '../domain/swissEvent';
import type {Book} from '../circuit/league';
import {periodsOf,withPeriods} from '../circuit/periods';
import type {Stores} from '../circuit/CircuitPage';
import {currentRaw,decodeBook,writeBook} from '../circuit/data';
import {coreReader} from '../infrastructure/coreDatabase';
import {withBrowserWrite,WORKSPACE_KEY,MULTISTAGE_KEY} from '../infrastructure/storageGate';
import {CIRCUITS} from '../infrastructure/partitions';
import {stageLegacyRemoval} from './useWorkspace';
import {stageMultiRemoval} from './useMultiStageWorkspace';
import {vault} from '../infrastructure/vault';

export function removalList(w:Workspace,m:MultiStageWorkspace,book:Book){
 const refs=new Map<string,Set<string>>(),stars=new Set<string>();
 for(const l of book.leagues)for(const s of l.seasons)for(const item of s.items){
  const linked=refs.get(item.id)??new Set<string>();
  linked.add(l.name);refs.set(item.id,linked);
  if(item.star)stars.add(item.id);
 }
 const parent=new Set(m.groupStages?.map(g=>g.parentEventId));
 const archived=new Set(book.archive.map(f=>f.id));
 const items=[
  ...w.tournaments.map(e=>({e,type:'淘汰赛'})),
  ...m.events.map(e=>({e,type:'瑞士轮'})),
  ...(m.composedEvents??[]).map(e=>({e,type:e.kind==='flow-event'?'自由组合':e.standalone?'小组赛':'组合赛事'}))];
 const seen=new Set<string>(),dup=new Set<string>();
 for(const {e} of items){if(seen.has(e.id))dup.add(e.id);seen.add(e.id)}
 return items.map(({e,type})=>({
  id:e.id,name:e.name,type,date:e.createdAt,links:[...refs.get(e.id)??[]],
  reason:book.systems?.some(s=>s.nodes.some(n=>n.event===e.id))?'赛事体系关联':e.lockedAt?'已锁定':stars.has(e.id)?'已收藏':parent.has(e.id)?'关联子阶段':archived.has(e.id)?'已有归档':dup.has(e.id)?'编号重复':''
 })).sort((a,b)=>b.date.localeCompare(a.date));
}

export function removalPlan(w:Workspace,m:MultiStageWorkspace,book:Book,ids:ReadonlySet<string>,allowLinked:boolean){
 const items=removalList(w,m,book).filter(r=>ids.has(r.id));
 if(!ids.size||items.length!==ids.size||items.some(r=>r.reason||(!allowLinked&&r.links.length)))
   throw Error('所选赛事已变化或受保护，请重新选择。');
 if(!items.some(r=>r.links.length))return book;
 return {...book,leagues:book.leagues.map(l=>{
  if(!l.seasons.some(s=>s.items.some(t=>ids.has(t.id))))return l;
  return {...l,lineage:[...l.lineage,crypto.randomUUID()],seasons:l.seasons.map(s=>{
   if(!s.items.some(t=>ids.has(t.id)))return s;
   if(!s.periods)return {...s,items:s.items.filter(t=>!ids.has(t.id))};
   return withPeriods(s,periodsOf(s).flatMap(p=>{
    const items=p.items.filter(t=>!ids.has(t.id));
    return items.length||p.name||!p.items.length?[{...p,items}]:[];
   }));
  })};
 })};
}
export function deletionSnapshot({store,multi}:Stores){
 return {w:store.state,m:multi.state,left:store.rawSnapshot(),right:multi.rawSnapshot(),raw:currentRaw()};
}
export async function quickDelete(input:Stores,review:ReturnType<typeof deletionSnapshot>,selection:Set<string>,allowLinked:boolean){
 const {store,multi}=input,{w,m,left,right,raw}=review;
 if([store,multi].some(s=>s.blocked||s.unsaved||s.needsMigration||s.migrationPending)||store.state!==w||multi.state!==m)
  throw Error('工作区已变化或有未保存内容，请先返回赛事列表核对。');
 const ids=new Set(selection),book=decodeBook(raw),after=removalPlan(w,m,book,ids,allowLinked);
 const publish=await withBrowserWrite(async port=>{
  if(port.getItem(WORKSPACE_KEY)!==left||port.getItem(MULTISTAGE_KEY)!==right||port.getItem(CIRCUITS)!==raw)
    throw Error('存档已经更新，请关闭窗口并重新选择。');
  const actions=[stageLegacyRemoval(port,left,w,ids),stageMultiRemoval(port,right,m,ids)];
  if(after!==book)writeBook(port,raw,after);
  if(window.StudioVault)await vault().backup(Number(coreReader.getItem('revision')),'快速删除前 · '+ids.size+' 届');
  return actions;
 });
 for(const accept of publish)accept?.();
 store.reload();multi.reload();
}
