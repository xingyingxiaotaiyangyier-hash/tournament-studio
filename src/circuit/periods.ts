import type { Item, Season } from './league';

export type PeriodInfo = {hold?:boolean;id:string; name:string; half:number; size:number};
export type Period = Omit<PeriodInfo,'size'> & {items:Item[]};

// The old flat timeline stays the source of truth for exports and archive filters.
// Boundaries are stored only when the user explicitly groups events.
export function periodsOf(s:Season):Period[] {
  if(!s.periods)return s.items.map(it=>({id:'solo/'+it.id,name:'',half:it.half,items:[it]}));
  let start=0;
  return s.periods.map(({size,...info})=>{
    const items=s.items.slice(start,start+size);
    start+=size;
    return {...info,items};
  });
}
export function withPeriods(s:Season,periods:Period[]):Season {
  return {...s,ordered:true,
    periods:periods.map(p=>({...(p.hold?{hold:true}:{}),id:p.id,name:p.name.trim(),half:p.half,size:p.items.length})),
    items:periods.flatMap(p=>p.items.map(it=>({...it,half:p.half})))};
}
export function newPeriod(half:number,name='',items:Item[]=[]):Period{
  return {id:crypto.randomUUID(),name,half,items};
}
export function rearrange<T>(input:T[],from:number,to:number){
  if(from===to||from<0||to<0||to>=input.length||from>=input.length)return input;
  const result=input.slice();
  result.splice(to,0,result.splice(from,1)[0]!);
  return result;
}
export function groupSelected(periods:Period[],selected:Set<string>,target:string,half:number,name:string){
  const chosen=periods.flatMap(p=>p.items.filter(it=>selected.has(it.id)));
  if(target&&!periods.some(p=>p.id===target))throw Error('没有找到目标时间段。');
  const next:Period[]=[];
  let inserted=false;
  for(const p of periods){
    if(p.id===target){
      next.push({...p,items:[...p.items,...chosen.filter(it=>!p.items.includes(it))]});
      continue;
    }
    const items=p.items.filter(it=>!selected.has(it.id));
    if(!target&&!inserted&&p.items.length>items.length){
      next.push(newPeriod(half,name,chosen));inserted=true;
    }
    // Keep named empty slots so the user can schedule future events in them.
    if(items.length||p.name.trim()||!p.items.length)next.push({...p,items});
  }
  if(!target&&!inserted)next.push(newPeriod(half,name,chosen));
  return next;
}
export const dateSort=(a:Item,b:Item)=>Date.parse(a.date)-Date.parse(b.date);
export function addItem(s:Season,item:Item,target:string){
  if(!s.periods&&!target){
    const items=[...s.items,item];
    return {...s,items:s.ordered?items:items.sort(dateSort)};
  }
  const periods=periodsOf(s);
  const dest=periods.find(p=>p.id===target);
  if(target&&!dest)throw Error('目标时间段已变化，请重新选择。');
  if(dest)dest.items=[...dest.items,item];
  else periods.push(newPeriod(item.half,'',[item]));
  return withPeriods(s,periods);
}
export function removeItem(s:Season,id:string){
  if(!s.periods)return {...s,items:s.items.filter(it=>it.id!==id)};
  return withPeriods(s,periodsOf(s).flatMap(p=>{
    const items=p.items.filter(it=>it.id!==id);
    return items.length||p.name||!p.items.length?[{...p,items}]:[];
  }));
}
