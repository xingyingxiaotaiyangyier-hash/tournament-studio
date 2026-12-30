import {markPeriods} from './time'
import {periodsOf,withPeriods,type Period} from '../circuit/periods'
import {initial,stableHalf,type Book,type Season,type Fact} from '../circuit/league'
import {capacities,link,nextSystem,node,uid,validateSystem,type System} from './model'
import type {Context} from './results'
import {ranking,eventOf} from './results'
import type {MultiStageWorkspace} from '../domain/swissEvent'

// A series created before schedules existed can be opened without a database migration.
// Persist the projection only as part of the first explicit edit.
export function project(book:Book,id:string,facts:Map<string,Fact>,multi:MultiStageWorkspace){
 const original=book.leagues.find(l=>'series/'+l.id===id)
 if(!original||book.systems?.some(s=>s.id===id||s.season===original.seasons.at(-1)?.id&&s.league===original.id))return book
 const season=original.seasons.at(-1)!
 const flow=new Map(multi.composedEvents?.map(e=>[e.id,e]))
 const periods=periodsOf(season)
 const sys:System={id,league:original.id,name:original.name,year:original.seasons.length,season:season.id,best:0,nodes:[],periods:[]}
 const groups=periods.map((p,i)=>{
  const name=p.name||'第 '+(i+1)+' 期'
  sys.periods.push(name)
  for(const item of p.items){
   const f=facts.get(item.id),e=flow.get(item.id)
   const v=node(f?.name??'缺少原档',i,e?.kind==='flow-event'?e.plan:undefined)
   sys.nodes.push({...v,id:'entry/'+item.id,level:item.level,event:item.id,scale:[]})
  }
  return {...p,name,id:id+'/'+i}
 })
 if(!sys.periods.length)sys.periods.push('第 1 期')
 const last=withPeriods(season,groups)
 const league={...original,seasons:[...original.seasons.slice(0,-1),last]}
 return {...book,version:2 as const,leagues:book.leagues.map(l=>l===original?league:l),systems:[...book.systems??[],validateSystem(sys)]}
}

// Synchronise the time line and the standings together. Never touch results or frozen entries.
export function syncSeason(y:Season,old:System,next:System,half:number,order?:number[]){
 if(y.closed)return y
 const original=periodsOf(y),prefix=old.id+'/'
 const entries=new Map(y.items.map(it=>[it.id,it]))
 const prior=new Set(old.nodes.map(n=>n.event).filter(Boolean))
 const groups:Period[]=next.periods.map((name,i)=>{
  const p=original.find(t=>t.id===prefix+(order?.[i]??i))
  const h=p?.half??half
  const items=next.nodes.flatMap(n=>{
   const it=n.event&&entries.get(n.event)
   if(n.period!==i||!it)return []
   return [{...it,half:h,level:n.level}]
  })
  return {id:prefix+i,name,half:h,items}
 })
 // Preserve periods managed by other schedules in older shared series.
 const other=original.map(p=>({...p,items:p.items.filter(it=>!prior.has(it.id))}))
 const out:Period[]=[]
 let k=0
 for(const p of other){
  if(!p.id.startsWith(prefix)){out.push(p);continue}
  if(p.items.length)out.push({...p,id:uid()})
  if(groups[k])out.push(groups[k++]!)
 }
 out.push(...groups.slice(k))
 const result=withPeriods(y,out)
 markPeriods(result,next)
 return result
}
export function movePeriod(s:System,from:number,to:number){
 const order=s.periods.map((_,i)=>i)
 order.splice(to,0,...order.splice(from,1))
 return {order,next:validateSystem({...s,periods:order.map(i=>s.periods[i]!),nodes:s.nodes.map(n=>({...n,period:order.indexOf(n.period)}))})}
}
export const defaults={schedule:true,rules:true,levels:true,strength:true,natural:true,roster:false}
export type Inherit=typeof defaults
export function rollover(s:System,c:Context,opt:Inherit){
 const old=c.league.seasons.at(-1)!
 if(old.id!==s.season||old.closed||s.archived)throw Error('只能结算当前赛季')
 if(s.nodes.some(n=>!eventOf(n,c)?.done)||old.items.some(i=>!c.facts.get(i.id)?.done))throw Error('请先完成本季赛事或移出未完成的计划。')
 const source={...s,nodes:opt.schedule?s.nodes:[],periods:opt.schedule?s.periods:['第 1 期']}
 if(source.nodes.some(n=>!n.plan))throw Error('请在赛事设置中补齐外部赛事的跨季赛制，或取消沿用赛程。')
 const ranks=new Map(source.nodes.map(n=>[n.id,ranking(n,c).flat()]))
 const season={...old,mode:old.stable?(opt.natural?'season' as const:'off' as const):old.mode}
 const league={...c.league,seasons:[...c.league.seasons.slice(0,-1),season]}
 const input={...source,nodes:source.nodes.map(n=>({...n,dynamic:opt.rules&&!opt.roster&&n.dynamic,links:opt.rules&&!opt.roster?n.links:[]}))}
 const next=nextSystem(input,league,c.w,ranks)
 const y=next.l.seasons.at(-1)!
 if(!opt.strength)y.opening=Object.fromEntries([...new Set([...c.w.participants.map(p=>p.id),...c.facts.values()].flatMap(v=>typeof v==='string'?[v]:v.teams.map(t=>t.id)))].map(id=>[id,initial(league,id)]))
 if(!old.stable)next.l.half=stableHalf
 if(!opt.schedule){next.s.best=0;delete next.s.edition}
 if(!opt.rules||opt.roster)for(const n of next.s.nodes)delete n.seedDraw
 next.s.nodes.forEach((n,i)=>{
  const prior=source.nodes[i]!,f=eventOf(prior,c)!
  if(!opt.levels)n.level='A'
  if(!opt.rules)n.scale=[]
  if(opt.roster){
   const ids=prior.freeze??f.teams.map(t=>t.id)
   if(ids.length!==n.plan!.size)throw Error(n.name+' 的原参赛名单与赛制人数不一致')
   let j=0
   n.links=capacities(n.plan!).flatMap((count,at)=>{
    const teams=ids.slice(j,j+count);j+=count
    return count?[{...link('team',count,'',teams),at}]:[]
   })
  }
 })
 validateSystem(next.s)
 return next
}

